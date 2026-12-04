import fs from 'fs';
import path from 'path';
import { projectPath } from '../config/paths.js';

const INDEXABLE_EXTENSIONS = new Set(['.tex', '.ltx', '.sty', '.cls', '.bib']);
const TEX_EXTENSIONS = new Set(['.tex', '.ltx']);
const GRAPHIC_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp']);
const MAX_INDEXED_FILES = 1000;
const MAX_INDEXED_BYTES = 12 * 1024 * 1024;
const MAX_SYMBOLS_PER_KIND = 5000;

function withoutLatexComments(source) {
  return source.replace(/(^|[^\\])%.*$/gm, '$1');
}

function addSymbol(map, name, file) {
  const clean = name?.trim();
  if (!clean || clean.length > 200 || map.size >= MAX_SYMBOLS_PER_KIND || map.has(clean)) return;
  map.set(clean, { name: clean, file });
}

function collectLatexSymbols(source, file, output) {
  const text = withoutLatexComments(source);
  let match;

  const labels = /\\label\s*\{([^{}\r\n]+)\}/g;
  while ((match = labels.exec(text))) addSymbol(output.labels, match[1], file);

  const commands = /\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator)\*?\s*\{?\s*(\\[A-Za-z@]+)\s*\}?/g;
  while ((match = commands.exec(text))) addSymbol(output.commands, match[1], file);

  const environments = /\\(?:newenvironment|renewenvironment|provideenvironment|newtheorem)\*?\s*\{([^{}\r\n]+)\}/g;
  while ((match = environments.exec(text))) addSymbol(output.environments, match[1], file);
}

function collectBibSymbols(source, file, output) {
  const entries = /@([A-Za-z]+)\s*\{\s*([^,\s{}]+)\s*,/g;
  let match;
  while ((match = entries.exec(source))) {
    if (/^(?:comment|preamble|string)$/i.test(match[1])) continue;
    addSymbol(output.citations, match[2], file);
  }
}

function sortedSymbols(map) {
  return [...map.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Build a bounded, read-only symbol index for editor completion. No project
 * source is returned to the browser, and symlinks are never followed.
 */
export function scanCompletionIndex(root) {
  const symbols = {
    labels: new Map(),
    citations: new Map(),
    commands: new Map(),
    environments: new Map(),
  };
  const files = { tex: [], graphics: [], bibliography: [] };
  let indexedFiles = 0;
  let indexedBytes = 0;
  let truncated = false;

  const visit = (directory) => {
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === '.DS_Store') continue;
      const absolute = path.join(directory, entry.name);
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (!stat.isFile()) continue;

      const relative = path.relative(root, absolute).replace(/\\/g, '/');
      const extension = path.extname(entry.name).toLowerCase();
      if (TEX_EXTENSIONS.has(extension)) files.tex.push(relative);
      if (GRAPHIC_EXTENSIONS.has(extension)) files.graphics.push(relative);
      if (extension === '.bib') files.bibliography.push(relative);

      if (!INDEXABLE_EXTENSIONS.has(extension)) continue;
      if (indexedFiles >= MAX_INDEXED_FILES || indexedBytes + stat.size > MAX_INDEXED_BYTES) {
        truncated = true;
        continue;
      }

      const source = fs.readFileSync(absolute, 'utf8');
      indexedFiles += 1;
      indexedBytes += stat.size;
      if (extension === '.bib') collectBibSymbols(source, relative, symbols);
      else collectLatexSymbols(source, relative, symbols);
    }
  };

  if (fs.existsSync(root)) visit(root);
  for (const list of Object.values(files)) list.sort((a, b) => a.localeCompare(b));

  return {
    labels: sortedSymbols(symbols.labels),
    citations: sortedSymbols(symbols.citations),
    commands: sortedSymbols(symbols.commands),
    environments: sortedSymbols(symbols.environments),
    files,
    stats: { indexedFiles, indexedBytes, truncated },
  };
}

export function buildProjectCompletionIndex(projectId) {
  return scanCompletionIndex(projectPath(projectId));
}
