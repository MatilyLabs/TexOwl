import { spawn } from 'child_process';
import { createHash } from 'crypto';
import path from 'path';
import fs from 'fs';
import { projectPath, buildPath, resolveInProject } from '../config/paths.js';
import { parseLatexLog } from '../utils/parseLatexLog.js';
import { parseBibLog, bibLogIsCurrent, parseLatexmkBibMessages } from '../utils/parseBibLog.js';
import { validateRelativePath } from '../security/filePolicy.js';
import { runTool, whichTool } from './texToolchain.js';

/** Documents already rebuilt once after a bitmap-font (PK) fallback. */
const bitmapFontRetries = new Set();

const LATEX_TIMEOUT = parseInt(process.env.LATEX_TIMEOUT || '120000', 10);
const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT_COMPILES || '2', 10);

// Restricted shell escape, as Overleaf and TeX Live use by default: the engine
// may run only the distribution's allow-list (repstopdf for .eps images,
// extractbb, makeindex, kpsewhich, ...), never an arbitrary \write18 command.
// Fully disabling it made epstopdf warn on every graphicx document and left
// .eps figures unconverted. Both TeX Live and MiKTeX accept this spelling.
const SHELL_MODE_FLAG = '-shell-restricted';

/** Create every source sub-folder inside the build folder (see doCompile). */
export function mirrorSourceFolders(srcDir, outDir, rel = '', depth = 0) {
  if (depth > 8) return;
  let entries;
  try { entries = fs.readdirSync(path.join(srcDir, rel), { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const child = path.join(rel, entry.name);
    fs.mkdirSync(path.join(outDir, child), { recursive: true });
    mirrorSourceFolders(srcDir, outDir, child, depth + 1);
  }
}

/** TeX jobname for an input path: basename without its extension. */
function jobBase(file) {
  const base = path.basename(file);
  return base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
}

/**
 * Search roots used by TeX when the selected main document lives below the
 * project root. The main document's own directory wins; the recursive project
 * root then provides Overleaf-style lookup for shared sources and assets. A
 * trailing delimiter preserves the TeX distribution's standard search path.
 */
export function getProjectSearchEnv(projectRoot, mainDocumentDir, environment = process.env, outputDir = null, epsCacheDir = null) {
  const portable = (value) => path.resolve(value).replace(/\\/g, '/');
  const outputRoot = outputDir ? portable(outputDir).replace(/\/+$/, '') : null;
  const mainRoot = portable(mainDocumentDir).replace(/\/+$/, '');
  const projectTree = `${portable(projectRoot).replace(/\/+$/, '')}//`;
  const sourceRoots = [...new Set([mainRoot, projectTree])];
  // The EPS cache mirrors the project tree, so it gets the same two roots.
  // epstopdf then finds "<figure>-eps-converted-to.pdf" already up to date
  // and never writes a converted copy into the user's source folder.
  let cacheRoots = [];
  if (epsCacheDir) {
    const cacheRoot = portable(epsCacheDir).replace(/\/+$/, '');
    const mainRel = path.relative(path.resolve(projectRoot), path.resolve(mainDocumentDir)).replace(/\\/g, '/');
    const mainInsideProject = mainRel && !mainRel.startsWith('..') && !path.isAbsolute(mainRel);
    cacheRoots = [...new Set([mainInsideProject ? `${cacheRoot}/${mainRel}` : cacheRoot, `${cacheRoot}//`])];
  }
  const texRoots = [...new Set([outputRoot, ...sourceRoots, ...cacheRoots].filter(Boolean))];
  const searchValue = (name, roots = sourceRoots) => [
    ...roots,
    ...(environment[name] ? [environment[name]] : []),
  ].join(path.delimiter) + path.delimiter;

  return {
    // The active build directory must win for .aux/.toc lookups. Otherwise a
    // stale generated file in the source tree can shadow the current build and
    // leave valid citations as question marks.
    TEXINPUTS: searchValue('TEXINPUTS', texRoots),
    BIBINPUTS: searchValue('BIBINPUTS'),
    BSTINPUTS: searchValue('BSTINPUTS'),
  };
}

const EPS_CONVERTED_SUFFIX = '-eps-converted-to.pdf';
const MAX_EPS_FILES = 200;
const EPS_TIMEOUT = 60000;

/** Project-relative paths of every .eps file (hidden folders skipped). */
function listEpsFiles(root) {
  const found = [];
  const walk = (dir, rel) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (found.length >= MAX_EPS_FILES || entry.name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), childRel);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.eps')) found.push(childRel);
    }
  };
  walk(root, '');
  return found;
}

/** Where the converted PDF for a project-relative .eps file is cached. */
export function epsCachePath(cacheDir, relEps) {
  return path.join(cacheDir, ...`${relEps.slice(0, -'.eps'.length)}${EPS_CONVERTED_SUFFIX}`.split('/'));
}

/**
 * Convert the project's EPS figures to PDF inside the build folder before TeX
 * runs. pdfTeX/LuaTeX would otherwise convert them through restricted shell
 * escape, which writes next to the figure relative to TeX's working directory:
 * that pollutes the source folder, and fails outright when the main document
 * sits in a subfolder. Ghostscript runs in -dSAFER mode (epstopdf's default).
 * Returns warnings; a failed conversion leaves TeX to report the figure.
 */
export async function prepareEpsFigures(srcDir, cacheDir, { tool = null } = {}) {
  const files = listEpsFiles(srcDir);
  if (!files.length) return { converted: 0, warnings: [] };
  const converter = tool || (whichTool('epstopdf') ? 'epstopdf' : whichTool('miktex-epstopdf') ? 'miktex-epstopdf' : null);
  if (!converter) {
    return { converted: 0, warnings: ['EPS figures need epstopdf (part of TeX Live and MiKTeX) and Ghostscript; neither was found.'] };
  }
  const warnings = [];
  let converted = 0;
  for (const rel of files) {
    const source = path.join(srcDir, ...rel.split('/'));
    const target = epsCachePath(cacheDir, rel);
    try {
      const sourceTime = fs.statSync(source).mtimeMs;
      if (fs.existsSync(target) && fs.statSync(target).mtimeMs >= sourceTime) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.rmSync(target, { force: true });
      await runTool(converter, [`--outfile=${target}`, source], { timeout: EPS_TIMEOUT, cwd: path.dirname(target) });
      if (!fs.existsSync(target)) throw new Error('no PDF was produced');
      converted += 1;
    } catch (error) {
      fs.rmSync(target, { force: true });
      warnings.push(`Could not convert ${rel} to PDF: ${String(error.message || error).split('\n')[0]}`);
    }
  }
  return { converted, warnings };
}

/**
 * True when the final log reports an unresolved citation/reference whose
 * mapping is already present in the auxiliary file. That state only needs one
 * more TeX pass; it is different from a genuinely missing bibliography key.
 */
export function needsReferenceConvergence(logContent, auxContent) {
  if (!logContent || !auxContent) return false;

  const mappingExists = (command, key) => auxContent.includes(`\\${command}{${key}}`);
  const hasResolvableWarning = (kind, command) => {
    const expression = new RegExp(kind + "\\s+[`']([^`']+)[`'][^\\r\\n]*undefined", 'gi');
    return [...logContent.matchAll(expression)].some((match) => mappingExists(command, match[1]));
  };

  return hasResolvableWarning('Citation', 'bibcite')
    || hasResolvableWarning('Reference', 'newlabel');
}

// What a draft or chapter-only compile adds to its copy of the main
// document goes on existing lines, never on new ones, so every line number
// TeX reports is the line in the user's file.
const DRAFT_PREFIX = '\\PassOptionsToPackage{draft}{graphicx}';

/** Build the ephemeral main source used for graphics-free draft previews. */
export function createDraftSource(source) {
  return `${DRAFT_PREFIX}${source}`;
}

const AUXILIARY_SUFFIXES = [
  '.aux', '.bbl', '.bcf', '.toc', '.lof', '.lot', '.out', '.idx', '.ind',
  '.ilg', '.glo', '.gls', '.acn', '.acr', '.alg', '.run.xml',
];

function stripLatexComments(source) {
  return source.split(/\r?\n/).map((line) => {
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== '%') continue;
      let slashes = 0;
      for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) slashes++;
      if (slashes % 2 === 0) return line.slice(0, i) + ' '.repeat(line.length - i);
    }
    return line;
  }).join('\n');
}

function searchableLatex(source) {
  return stripLatexComments(source).replace(
    /\\begin\{(verbatim\*?|lstlisting|minted|comment)\}[\s\S]*?\\end\{\1\}/g,
    (block) => block.replace(/[^\r\n]/g, ' '),
  );
}

function commandMatches(source, command) {
  const matches = [];
  const expression = new RegExp(`(^|[^\\\\])\\\\${command}\\s*\\{([^{}\\r\\n]+)\\}`, 'gm');
  for (const match of searchableLatex(source).matchAll(expression)) {
    matches.push({
      reference: match[2].trim(),
      start: match.index + match[1].length,
      end: match.index + match[0].length,
    });
  }
  return matches;
}

function commandReferences(source, command) {
  return commandMatches(source, command).map((match) => match.reference);
}

function resolveTexReference(projectId, reference, fromFile = '') {
  if (!reference || /[\\{}#$]/.test(reference)) return null;
  const candidate = path.posix.extname(reference) ? reference : `${reference}.tex`;
  const fromDirectory = path.posix.dirname(fromFile.replace(/\\/g, '/'));
  const candidates = fromDirectory === '.'
    ? [candidate]
    : [path.posix.join(fromDirectory, candidate), candidate];

  for (const relativePath of [...new Set(candidates)]) {
    const validation = validateRelativePath(relativePath, { kind: 'file' });
    if (!validation.ok || validation.extension !== '.tex') continue;
    const absolute = resolveInProject(projectId, validation.path);
    if (absolute && fs.existsSync(absolute) && fs.statSync(absolute).isFile()) {
      return { path: validation.path, absolute };
    }
  }
  return null;
}

function titleFromSource(source, fallbackPath) {
  const match = searchableLatex(source).match(/\\(?:part|chapter|section)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/);
  if (match) {
    const plain = match[1]
      .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?/g, '')
      .replace(/[{}~]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (plain) return plain;
  }
  const base = path.posix.basename(fallbackPath, '.tex');
  return base.replace(/[-_]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function structuralTitleFromSource(source) {
  const match = searchableLatex(source).match(/\\(?:part|chapter|section)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/);
  if (!match) return null;
  return titleFromSource(source, '');
}

function inputClosure(projectId, entryPath) {
  const files = [];
  const visited = new Set();
  const visit = (filePath) => {
    if (visited.has(filePath)) return;
    visited.add(filePath);
    const absolute = resolveInProject(projectId, filePath);
    if (!absolute || !fs.existsSync(absolute)) return;
    files.push(filePath);
    const source = fs.readFileSync(absolute, 'utf8');
    for (const reference of commandReferences(source, 'input')) {
      const resolved = resolveTexReference(projectId, reference, filePath);
      if (resolved) visit(resolved.path);
    }
  };
  visit(entryPath);
  return files;
}

/** Find file-backed document parts that TexOwl can isolate safely. */
export function discoverCompileScopes(projectId, mainFile = 'main.tex') {
  const mainValidation = validateRelativePath(mainFile, { kind: 'file' });
  const mainAbsolute = mainValidation.ok && mainValidation.extension === '.tex'
    ? resolveInProject(projectId, mainValidation.path)
    : null;
  if (!mainAbsolute || !fs.existsSync(mainAbsolute)) {
    return { mainFile, scopes: [], supported: false, reason: 'Main document was not found.' };
  }

  const scopes = [];
  const seenScopes = new Set();
  const visitedInputs = new Set();
  const visitInputs = (filePath) => {
    if (visitedInputs.has(filePath)) return;
    visitedInputs.add(filePath);
    const absolute = resolveInProject(projectId, filePath);
    if (!absolute || !fs.existsSync(absolute)) return;
    const source = fs.readFileSync(absolute, 'utf8');

    for (const includeToken of commandReferences(source, 'include')) {
      const resolved = resolveTexReference(projectId, includeToken, filePath);
      if (!resolved || seenScopes.has(resolved.path)) continue;
      seenScopes.add(resolved.path);
      const includeSource = fs.readFileSync(resolved.absolute, 'utf8');
      scopes.push({
        id: resolved.path,
        path: resolved.path,
        kind: 'include',
        includeToken,
        label: titleFromSource(includeSource, resolved.path),
        files: inputClosure(projectId, resolved.path),
      });
    }

    for (const inputToken of commandReferences(source, 'input')) {
      const resolved = resolveTexReference(projectId, inputToken, filePath);
      if (resolved) visitInputs(resolved.path);
    }
  };
  visitInputs(mainValidation.path);

  // Unlike \include, \input has no native \includeonly mechanism. Direct
  // body-level inputs are still safe to isolate when their target owns a
  // structural heading; preamble/config and figure snippets stay shared.
  const mainSource = fs.readFileSync(mainAbsolute, 'utf8');
  const searchableMain = searchableLatex(mainSource);
  const documentStart = searchableMain.search(/\\begin\s*\{document\}/);
  const documentEnd = searchableMain.search(/\\end\s*\{document\}/);
  const bodyInputParts = documentStart < 0 ? [] : commandMatches(mainSource, 'input')
    .filter((match) => match.start > documentStart && (documentEnd < 0 || match.start < documentEnd))
    .map((match) => ({
      ...match,
      resolved: resolveTexReference(projectId, match.reference, mainValidation.path),
    }))
    .filter((match) => {
      if (!match.resolved) return false;
      const targetSource = fs.readFileSync(match.resolved.absolute, 'utf8');
      return Boolean(structuralTitleFromSource(targetSource));
    });
  const inputTokens = [...new Set(bodyInputParts.map((part) => part.reference))];
  // A document may mix both kinds of parts: an \include part also leaves out
  // the \input parts (createScopedSource).
  for (const scope of scopes) scope.inputTokens = inputTokens;

  for (const part of bodyInputParts) {
    const { resolved } = part;
    if (seenScopes.has(resolved.path)) continue;
    seenScopes.add(resolved.path);
    const inputSource = fs.readFileSync(resolved.absolute, 'utf8');
    scopes.push({
      id: resolved.path,
      path: resolved.path,
      kind: 'input',
      inputToken: part.reference,
      inputTokens,
      label: structuralTitleFromSource(inputSource) || titleFromSource(inputSource, resolved.path),
      files: inputClosure(projectId, resolved.path),
    });
  }

  return {
    mainFile: mainValidation.path,
    scopes,
    supported: scopes.length > 0,
    reason: scopes.length > 0
      ? null
      : 'No file-backed document parts were found. Use \\include{...} or a body-level \\input{...} file containing a chapter or section heading.',
  };
}

/** Inject compile controls into an ephemeral copy of the main source. */
export function createScopedSource(source, scopeOrIncludeToken, { draft = false } = {}) {
  const scope = typeof scopeOrIncludeToken === 'string'
    ? { kind: 'include', includeToken: scopeOrIncludeToken }
    : scopeOrIncludeToken;
  const prefix = draft ? DRAFT_PREFIX : '';
  const siblingTokens = new Set(scope?.inputTokens || []);

  // Blank out the body-level \input parts other than `keepToken` (same
  // length, so line numbers in errors stay right).
  const withoutOtherInputs = (text, keepToken) => {
    if (siblingTokens.size === 0) return text;
    const searchable = searchableLatex(text);
    const documentStart = searchable.search(/\\begin\s*\{document\}/);
    const documentEnd = searchable.search(/\\end\s*\{document\}/);
    if (documentStart < 0) throw new Error('Scoped compilation requires \\begin{document}.');
    let generated = text;
    const omitted = commandMatches(text, 'input')
      .filter((match) => match.start > documentStart && (documentEnd < 0 || match.start < documentEnd))
      .filter((match) => siblingTokens.has(match.reference) && match.reference !== keepToken)
      .sort((a, b) => b.start - a.start);
    for (const match of omitted) {
      const blank = text.slice(match.start, match.end).replace(/[^\r\n]/g, ' ');
      generated = generated.slice(0, match.start) + blank + generated.slice(match.end);
    }
    return generated;
  };

  // \includeonly{...} right after \documentclass: an empty list leaves out
  // every \include part.
  const withIncludeOnly = (text, includeToken) => {
    const documentClass = /\\documentclass(?:\s*\[[^\]]*\])?\s*\{[^{}]+\}/.exec(searchableLatex(text));
    if (!documentClass) throw new Error('Scoped compilation requires a main document with \\documentclass.');
    const insertionPoint = documentClass.index + documentClass[0].length;
    return `${text.slice(0, insertionPoint)}\\includeonly{${includeToken}}${text.slice(insertionPoint)}`;
  };

  if (scope?.kind === 'input') {
    const selectedToken = scope.inputToken;
    if (!selectedToken || !siblingTokens.has(selectedToken)) {
      throw new Error('Input-scoped compilation requires a selected body-level input.');
    }
    let generated = withoutOtherInputs(source, selectedToken);
    // Leave out the \include parts too, when the document has any.
    if (commandReferences(source, 'include').length > 0) generated = withIncludeOnly(generated, '');
    return `${prefix}${generated}`;
  }

  const includeToken = scope?.includeToken;
  if (!includeToken) throw new Error('Include-scoped compilation requires an include target.');
  return `${prefix}${withIncludeOnly(withoutOtherInputs(source, null), includeToken)}`;
}

function scopeDirectoryName(scope) {
  const stem = path.posix.basename(scope, '.tex').replace(/[^a-z0-9_-]/gi, '-').slice(0, 36) || 'part';
  const digest = createHash('sha256').update(scope).digest('hex').slice(0, 12);
  return `${stem}-${digest}`;
}

export function getCompileOutputDir(projectId, { draft = false, scope = null } = {}) {
  const root = buildPath(projectId);
  if (scope) return path.join(root, 'scopes', scopeDirectoryName(scope), draft ? 'draft' : 'normal');
  return draft ? path.join(root, 'draft') : root;
}

function seedScopedAuxiliaryFiles(projectId, outDir, scope) {
  const root = buildPath(projectId);
  const mainAuxExists = fs.existsSync(root)
    && fs.readdirSync(root, { withFileTypes: true }).some((entry) => entry.isFile() && entry.name.endsWith('.aux'));
  if (!mainAuxExists) return false;

  const selectedAux = scope.replace(/\.tex$/i, '.aux').toLowerCase();
  const visit = (directory, relative = '') => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!relative && (entry.name === 'draft' || entry.name === 'scopes' || entry.name === SAVED_BUILD_DIR)) continue;
      const source = path.join(directory, entry.name);
      const nextRelative = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) {
        visit(source, nextRelative);
        continue;
      }
      const portable = nextRelative.replace(/\\/g, '/').toLowerCase();
      if (portable === selectedAux || !AUXILIARY_SUFFIXES.some((suffix) => portable.endsWith(suffix))) continue;
      const destination = path.join(outDir, nextRelative);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
    }
  };
  visit(root);
  return true;
}

// Map project.compiler → latexmk engine flag
const ENGINE_FLAGS = {
  pdflatex: '-pdf',
  xelatex: '-xelatex',
  lualatex: '-lualatex',
};

/** Draft previews bypass Perl-based latexmk entirely. */
export function getDraftCompilerInvocation({ compiler, fileBase, outDir, compileTarget, srcDir = outDir, platform = process.platform }) {
  const engine = ENGINE_FLAGS[compiler] ? compiler : 'pdflatex';
  const texifyEngine = { pdflatex: 'pdftex', xelatex: 'xetex', lualatex: 'luatex' }[engine];
  const engineArgs = [
    SHELL_MODE_FLAG, '-interaction=nonstopmode', '-synctex=1', '-file-line-error',
    `-jobname=${fileBase}`,
    `-output-directory=${outDir}`,
    compileTarget,
  ];

  if (platform === 'win32') {
    return {
      command: 'texify',
      args: [
        '--batch', '--pdf', '--language=LaTeX', `--engine=${texifyEngine}`, `--job-name=${fileBase}`,
        '--synctex=1', '--max-iterations=1',
        `--include-directory=${srcDir}`,
        `--tex-option=${SHELL_MODE_FLAG}`,
        '--tex-option=-file-line-error',
        compileTarget,
      ],
      cwd: outDir,
      fallback: { command: engine, args: engineArgs },
    };
  }

  return { command: engine, args: engineArgs, cwd: srcDir, fallback: null };
}

/**
 * Kill a spawned compiler and its whole process tree.
 *
 * latexmk spawns engine children (pdflatex/xelatex/biber). On Windows,
 * `taskkill /T` walks the parent-PID chain — but if an intermediate parent
 * already exited, orphaned engines survive and keep spinning at 100% CPU.
 * So after the tree kill we also sweep: kill any TeX engine process whose
 * command line contains THIS compile's project UUID (it appears in the
 * -outdir/-output-directory argument of every engine invocation, is unique
 * per project, and needs no escaping — no collateral damage possible).
 */
// Kill sweeps still running, per project. The sweep matches every engine
// process of the project, so the next compile of that project must not start
// until it has finished, or the sweep would kill the new compile too.
const pendingKills = new Map(); // projectId -> Promise
const KILL_SWEEP_WAIT_MS = 15_000;

function waitForKills(projectId) {
  const pending = pendingKills.get(projectId);
  if (!pending) return Promise.resolve();
  return Promise.race([pending, new Promise((resolve) => setTimeout(resolve, KILL_SWEEP_WAIT_MS).unref?.())]);
}

function processDone(processHandle) {
  return new Promise((resolve) => {
    processHandle.once('exit', resolve);
    processHandle.once('error', resolve);
  });
}

function killTree(child, projectId) {
  if (process.platform === 'win32') {
    const done = [];
    if (child.exitCode === null && !child.killed) {
      done.push(processDone(spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })));
    }
    const needle = String(projectId).replace(/[^a-zA-Z0-9-]/g, '');
    if (needle.length >= 8) {
      const ps = [
        "Get-CimInstance Win32_Process -Filter \"Name='pdflatex.exe' or Name='xelatex.exe' or Name='lualatex.exe' or Name='luahbtex.exe' or Name='biber.exe' or Name='bibtex.exe' or Name='latexmk.exe' or Name='perl.exe'\"",
        `| Where-Object { $_.CommandLine -like '*${needle}*' }`,
        '| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
      ].join(' ');
      done.push(processDone(spawn('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true })));
    }
    if (done.length) {
      const all = Promise.all([pendingKills.get(projectId), ...done]).then(() => {});
      pendingKills.set(projectId, all);
      all.then(() => { if (pendingKills.get(projectId) === all) pendingKills.delete(projectId); });
    }
  } else if (child.exitCode === null && !child.killed) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

/**
 * True when a project file the last build read (a \input, a .bib, a figure)
 * no longer exists. latexmk treats a vanished source as "nothing to do" and
 * reports the old PDF as up to date, so the caller forces a rebuild (-g),
 * which then reports the missing file. Files that were already missing at
 * the last build (size -1 in latexmk's database) do not count.
 */
export function sourcesGoneSinceLastBuild(fdbPath, srcDir) {
  let text;
  try { text = fs.readFileSync(fdbPath, 'utf8'); } catch { return false; }
  const root = path.resolve(srcDir);
  let inSources = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('[')) { inSources = true; continue; }
    if (/^\s+\((generated|rewritten before read)\)/.test(line)) { inSources = false; continue; }
    if (!inSources) continue;
    const match = line.match(/^\s+"([^"]+)"\s+\S+\s+(-?\d+)\s/);
    if (!match || match[2] === '-1') continue;
    const absolute = path.resolve(root, match[1]);
    const relative = path.relative(root, absolute);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
    if (!fs.existsSync(absolute)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Killed runs. An engine that is killed (Stop button, timeout, the server
// closing) leaves the files it was writing empty or cut short: the .aux,
// .out and .toc, the PDF. The next run reads them: BibTeX fails on the empty
// .aux, latexmk stops there, and so does every later compile until a Clean.
//
// So each run first copies its build folder aside. A run that ends by itself
// removes the copy; after a kill the copy is put back, which also keeps the
// last finished PDF. A copy that is still there when a run starts means the
// last run never ended, and is put back first.
// ---------------------------------------------------------------------------
const SAVED_BUILD_DIR = '.texowl-before-run';
const SAVED_BUILD_READY = 'ready'; // written last: the copy is complete
// Folders of the main build folder that are builds or caches of their own.
const OWN_BUILD_DIRS = new Set(['draft', 'scopes', 'eps-cache']);
// Files a run that ended by itself never leaves empty.
const NEVER_EMPTY_SUFFIXES = ['.aux', '.pdf', '.xdv', '.fdb_latexmk'];

/** Relative paths of the files of one build folder. */
function listBuildFiles(dir, isMainBuild, rel = '', depth = 0, found = []) {
  if (depth > 12) return found;
  let entries;
  try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    if (!rel && (entry.name === SAVED_BUILD_DIR || (isMainBuild && OWN_BUILD_DIRS.has(entry.name)))) continue;
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) listBuildFiles(dir, isMainBuild, child, depth + 1, found);
    else if (entry.isFile()) found.push(child);
  }
  return found;
}

function discardSavedBuild(outDir) {
  const saved = path.join(outDir, SAVED_BUILD_DIR);
  try {
    // The mark goes first: a copy that is half removed is never put back.
    fs.rmSync(path.join(saved, SAVED_BUILD_READY), { force: true });
    fs.rmSync(saved, { recursive: true, force: true });
  } catch {
    // The next run removes what is left: it has no mark. (If the mark itself
    // stayed, the copy is whole; it is put back and the run compiles again.)
  }
}

function saveBuild(outDir, isMainBuild) {
  const saved = path.join(outDir, SAVED_BUILD_DIR);
  const files = path.join(saved, 'files');
  try {
    fs.rmSync(saved, { recursive: true, force: true }); // never mix in an older copy
    fs.mkdirSync(files, { recursive: true });
    for (const rel of listBuildFiles(outDir, isMainBuild)) {
      if (path.dirname(rel) !== '.') fs.mkdirSync(path.dirname(path.join(files, rel)), { recursive: true });
      fs.copyFileSync(path.join(outDir, rel), path.join(files, rel));
    }
    fs.writeFileSync(path.join(saved, SAVED_BUILD_READY), '');
  } catch {
    // Without a copy the run is not protected, but it must still start.
    discardSavedBuild(outDir);
  }
}

/** One try at putting the saved copy back. False when a file is still in use. */
function putBackSavedBuild(outDir, isMainBuild) {
  const saved = path.join(outDir, SAVED_BUILD_DIR);
  if (!fs.existsSync(saved)) return true;
  if (!fs.existsSync(path.join(saved, SAVED_BUILD_READY))) {
    discardSavedBuild(outDir); // never finished, so no run started on it
    return true;
  }
  const files = path.join(saved, 'files');
  const kept = new Set(listBuildFiles(files, false));
  let complete = true;
  // Files the killed run added have no finished content either.
  for (const rel of listBuildFiles(outDir, isMainBuild)) {
    if (kept.has(rel)) continue;
    try { fs.rmSync(path.join(outDir, rel), { force: true }); } catch { complete = false; }
  }
  for (const rel of kept) {
    try {
      if (path.dirname(rel) !== '.') fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
      fs.copyFileSync(path.join(files, rel), path.join(outDir, rel));
    } catch {
      complete = false;
    }
  }
  if (complete) discardSavedBuild(outDir);
  return complete;
}

/**
 * Put a build folder back as it was before the run that was killed. The
 * engine must be gone by now; a file it still holds for a moment (Windows)
 * is tried again. On false the copy stays, for the next run to try.
 */
async function restoreBuild(outDir, isMainBuild) {
  for (let attempt = 0; ; attempt += 1) {
    if (putBackSavedBuild(outDir, isMainBuild)) return true;
    if (attempt >= 2) return false;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

/** Before a run: repair what a killed run left, then save the folder for this run. */
async function protectBuild(outDir, isMainBuild, fileBase) {
  if (!(await restoreBuild(outDir, isMainBuild))) return; // the good copy stays the saved one
  // A folder damaged before these copies existed has nothing to put back.
  // Its sign is an empty .aux or PDF; such a build starts again from nothing.
  const cutShort = NEVER_EMPTY_SUFFIXES.some((suffix) => {
    const stat = fs.statSync(path.join(outDir, `${fileBase}${suffix}`), { throwIfNoEntry: false });
    return Boolean(stat?.isFile()) && stat.size === 0;
  });
  if (cutShort) {
    for (const rel of listBuildFiles(outDir, isMainBuild)) {
      try { fs.rmSync(path.join(outDir, rel), { force: true }); } catch { /* reported by the run itself */ }
    }
  }
  saveBuild(outDir, isMainBuild);
}

// Builds whose last run had a bibliography error: the next run uses -f.
const bibErrorBuilds = new Set();

// The Stop button: projects whose compile the user stopped, and the compiler
// process each project is running now (so it can be killed).
const stoppedProjects = new Set();
const runningCompilers = new Map(); // projectId -> { child, stop }

/**
 * Stop a project's compile: a queued one is dropped, a running one is killed
 * with its whole process tree, and any further pass of it (latexmk reruns)
 * does not start. Returns true when there was something to stop.
 */
export function stopCompile(projectId) {
  let stopped = false;
  for (let i = waiting.length - 1; i >= 0; i -= 1) {
    if (waiting[i].projectId !== projectId) continue;
    waiting[i].resolve({ success: false, cancelled: true, log: 'Compile stopped.', parsedLog: [] });
    waiting.splice(i, 1);
    stopped = true;
  }
  if (activeProjects.has(projectId)) {
    stoppedProjects.add(projectId);
    runningCompilers.get(projectId)?.stop();
    stopped = true;
  }
  return stopped;
}

/** Run one compiler process with a hard timeout. Resolves {code, output, timedOut, cancelled}. */
function runCompiler(cmd, args, cwd, killNeedle, extraEnv = {}) {
  if (stoppedProjects.has(killNeedle)) {
    return Promise.resolve({ code: null, output: '', timedOut: false, cancelled: true });
  }
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      detached: process.platform !== 'win32', // POSIX: own process group so we can kill -pid
      env: {
        ...process.env,
        ...extraEnv,
        // MiKTeX: install missing packages automatically instead of popping
        // a GUI prompt that hangs a headless compile forever.
        MIKTEX_AUTOINSTALL: '1',
        // Kpathsea-compatible engines: paranoid reads, writes only below cwd.
        openin_any: 'p',
        openout_any: 'p',
        // Defense in depth in addition to the explicit command-line switch:
        // if a switch is ever dropped, kpathsea engines fall back to
        // restricted ('p'), never to unrestricted.
        shell_escape: 'p',
      },
    });

    let output = '';
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (runningCompilers.get(killNeedle)?.child === child) runningCompilers.delete(killNeedle);
      resolve({ code, output, timedOut, cancelled });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, killNeedle);
      // Belt and braces: if even 'exit' doesn't arrive shortly, force-resolve
      setTimeout(() => finish(null), 5000);
    }, LATEX_TIMEOUT);

    runningCompilers.set(killNeedle, {
      child,
      stop: () => {
        cancelled = true;
        killTree(child, killNeedle);
        setTimeout(() => finish(null), 5000);
      },
    });

    child.stdout.on('data', (d) => { output += d.toString(); });
    child.stderr.on('data', (d) => { output += d.toString(); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (runningCompilers.get(killNeedle)?.child === child) runningCompilers.delete(killNeedle);
      reject(err);
    });
    // 'exit', NOT 'close': an orphaned grandchild (e.g. pdflatex spawned by
    // latexmk) inherits our pipes and would keep 'close' from ever firing.
    child.on('exit', (code) => finish(code));
  });
}

// ---------------------------------------------------------------------------
// Compile queue: global concurrency cap + one compile per project at a time.
// A second request for a project already compiling replaces any queued one
// (latest content wins — matches how users hammer the compile button).
// ---------------------------------------------------------------------------
let running = 0;
const waiting = []; // [{ projectId, job, resolve }]
const activeProjects = new Set();

function pump() {
  for (let i = 0; i < waiting.length && running < MAX_CONCURRENT; i++) {
    const entry = waiting[i];
    if (activeProjects.has(entry.projectId)) continue; // this project is busy
    waiting.splice(i, 1); i--;
    running++;
    activeProjects.add(entry.projectId);
    entry.job()
      .then(entry.resolve, (err) => entry.resolve({
        success: false,
        log: `Compile failed to start: ${err?.message || err}`,
        parsedLog: [],
      }))
      .finally(() => {
        running--;
        activeProjects.delete(entry.projectId);
        pump();
      });
  }
}

function enqueue(projectId, job) {
  return new Promise((resolve) => {
    // Replace a stale queued compile for the same project
    const idx = waiting.findIndex((w) => w.projectId === projectId);
    if (idx !== -1) {
      waiting[idx].resolve({
        success: false, superseded: true,
        log: 'Compile superseded by a newer request.', parsedLog: [],
      });
      waiting.splice(idx, 1);
    }
    waiting.push({ projectId, job, resolve });
    pump();
  });
}

/**
 * Compile a project.
 *
 * Design:
 * - Sources stay in data/projects/<id>; latexmk writes ALL artifacts
 *   (aux, log, pdf, synctex) to data/builds/<id> via -outdir.
 * - The build dir persists between runs → latexmk sees unchanged aux files
 *   and does fast incremental recompiles.
 * - SyncTeX is always generated (Phase 3 uses it for two-way jump).
 * - No base64: caller streams the PDF from disk via getOutputPdfPath().
 *
 * @returns {Promise<{success, log, parsedLog, timedOut?, pdfFile?}>}
 */
export const compileProject = (projectId, file = 'main.tex', compiler = 'pdflatex', options = {}) =>
  enqueue(projectId, async () => {
    stoppedProjects.delete(projectId); // a new compile: an earlier Stop is done
    // An earlier Stop may still be sweeping this project's engine processes.
    // (A Stop pressed during this wait still cancels the new compile.)
    await waitForKills(projectId);
    return doCompile(projectId, file, compiler, options)
      .finally(() => stoppedProjects.delete(projectId));
  });

async function doCompile(projectId, file, compiler, { draft = false, scope = null, clean = false } = {}) {
  const srcDir = projectPath(projectId);
  if (!fs.existsSync(srcDir)) {
    return { success: false, log: 'Project not found on server', parsedLog: [] };
  }
  // Defense in depth (routes validate too): the target must resolve inside
  // the project and must not look like a CLI flag for latexmk's argv.
  const targetValidation = validateRelativePath(file, { kind: 'file' });
  const absTarget = targetValidation.ok && targetValidation.extension === '.tex'
    ? resolveInProject(projectId, targetValidation.path)
    : null;
  if (!absTarget || !fs.existsSync(absTarget)) {
    return { success: false, log: `Main file "${file}" not found in project`, parsedLog: [] };
  }
  let selectedScope = null;
  if (scope != null) {
    if (typeof scope !== 'string') {
      return { success: false, log: 'Invalid compile scope.', parsedLog: [] };
    }
    const discovery = discoverCompileScopes(projectId, targetValidation.path);
    selectedScope = discovery.scopes.find((candidate) => candidate.id === scope) || null;
    if (!selectedScope) {
      return {
        success: false,
        log: `The requested document part "${scope}" is not a safe \\include or structural \\input target in the main document.`,
        parsedLog: [],
      };
    }
  }

  // Every scope/graphics combination owns its build state. This prevents a
  // partial or draft preview from changing the authoritative full build.
  const outDir = getCompileOutputDir(projectId, { draft, scope: selectedScope?.id });
  if (clean) fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  // TeX writes the .aux of \include{chapters/intro} to <outdir>/chapters/,
  // but never creates that folder: without it the build stops with
  // "I can't write on file chapters/intro.aux". Mirror the source folders.
  mirrorSourceFolders(srcDir, outDir);
  // Undo what a killed run left in this folder, and keep a copy of the
  // folder in case this run is killed (see "Killed runs" above).
  const isMainBuild = !draft && !selectedScope;
  await protectBuild(outDir, isMainBuild, jobBase(file));
  // Draft builds draw image boxes and XeLaTeX reads EPS itself (via
  // xdvipdfmx), so only pdfLaTeX/LuaLaTeX full builds need the EPS cache.
  let epsCacheDir = null;
  let epsWarnings = [];
  let epsConverted = 0;
  if (!draft && compiler !== 'xelatex') {
    epsCacheDir = path.join(buildPath(projectId), 'eps-cache');
    ({ warnings: epsWarnings, converted: epsConverted } = await prepareEpsFigures(srcDir, epsCacheDir));
  }
  const sourceSearchEnv = getProjectSearchEnv(srcDir, path.dirname(absTarget), process.env, outDir, epsCacheDir);

  const engineFlag = ENGINE_FLAGS[compiler] || ENGINE_FLAGS.pdflatex;
  // TeX's jobname is the BASENAME of the input — artifacts for
  // chapters/main.tex land at <outdir>/main.pdf, not chapters/main.pdf.
  const fileBase = jobBase(file);
  let compileTarget = file;
  let wrapperName = null; // the generated copy of the main document, if any

  if (draft || selectedScope) {
    // Generate an ephemeral source instead of touching the user's document.
    // Draft keeps image dimensions as labelled boxes; scope uses includeonly.
    const wrapperPath = path.join(outDir, selectedScope ? '__texowl_scoped__.tex' : '__texowl_draft__.tex');
    const source = fs.readFileSync(absTarget, 'utf8');
    let generatedSource;
    try {
      generatedSource = selectedScope
        ? createScopedSource(source, selectedScope, { draft })
        : createDraftSource(source);
    } catch (error) {
      return { success: false, log: error.message, parsedLog: [] };
    }
    fs.writeFileSync(wrapperPath, generatedSource, 'utf8');
    compileTarget = wrapperPath;
    wrapperName = path.basename(wrapperPath);
  }

  const scopeWarnings = [...epsWarnings];
  if (selectedScope) {
    const seeded = seedScopedAuxiliaryFiles(projectId, outDir, selectedScope.path);
    if (!seeded) {
      scopeWarnings.push('References and page numbers may be incomplete until the full document has been compiled once.');
    }
    scopeWarnings.push('Bibliography, index, glossary, and cross-document references may be stale in this partial preview.');
  }

  let result;
  let latexmkArgs = null;
  let usedLatexmk = false;
  if (draft) {
    const invocation = getDraftCompilerInvocation({ compiler, fileBase, outDir, compileTarget, srcDir });
    const draftLog = path.join(outDir, `${fileBase}.log`);
    const logStamp = () => fs.statSync(draftLog, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const logBefore = logStamp();
    try {
      result = await runCompiler(invocation.command, invocation.args, invocation.cwd, projectId, sourceSearchEnv);
      // texify (Windows) runs BibTeX before the engine and gives up when
      // BibTeX reports an error: a bibliography with no citation yet, as in
      // the article template, or a mistake in the .bib. The engine then never
      // ran, and the log and PDF in the folder are those of the last draft,
      // which used to be shown as the result of this one. The draft is
      // typeset by the engine itself instead.
      if (invocation.fallback && !result.cancelled && !result.timedOut && !stoppedProjects.has(projectId)
        && logStamp() === logBefore) {
        result = await runCompiler(invocation.fallback.command, invocation.fallback.args, srcDir, projectId, sourceSearchEnv);
      }
    } catch (err) {
      if (err.code === 'ENOENT' && invocation.fallback) {
        try {
          result = await runCompiler(invocation.fallback.command, invocation.fallback.args, srcDir, projectId, sourceSearchEnv);
        } catch (fallbackError) {
          return {
            success: false, parsedLog: [],
            log: `No draft compiler found (tried ${invocation.command}, ${invocation.fallback.command}). Run "npm run doctor" in backend/ for setup help.\n${fallbackError.message}`,
          };
        }
      } else {
        return { success: false, log: err.message, parsedLog: [] };
      }
    }
  } else {
    latexmkArgs = [
      engineFlag,
      SHELL_MODE_FLAG,
      // A freshly converted figure may be one the last run could not find,
      // which latexmk does not track: force a rebuild in that case.
      // Likewise when a file the last build read was deleted, moved or renamed.
      ...(epsConverted > 0 || sourcesGoneSinceLastBuild(path.join(outDir, `${fileBase}.fdb_latexmk`), srcDir) ? ['-g'] : []),
      // After a BibTeX/Biber error latexmk stops at that rule on later runs
      // too, so edits never reach the PDF until the .bib is fixed. -f (force
      // mode) carries on to LaTeX; the bibliography error is still reported.
      ...(bibErrorBuilds.has(`${outDir}|${compileTarget}`) ? ['-f'] : []),
      '-interaction=nonstopmode',
      '-synctex=1',
      '-file-line-error',
      `-outdir=${outDir}`,
      ...(selectedScope ? [`-jobname=${fileBase}`] : []),
      compileTarget,
    ];

    try {
      result = await runCompiler('latexmk', latexmkArgs, srcDir, projectId, sourceSearchEnv);
      usedLatexmk = true;
    } catch (err) {
      if (err.code !== 'ENOENT') {
        return { success: false, log: err.message, parsedLog: [] };
      }

      const engine = ENGINE_FLAGS[compiler] ? compiler : 'pdflatex';
      const engineArgs = [
        SHELL_MODE_FLAG, '-interaction=nonstopmode', '-synctex=1', '-file-line-error',
        `-output-directory=${outDir}`,
        ...(selectedScope ? [`-jobname=${fileBase}`] : []),
        compileTarget,
      ];
      try {
        result = await runCompiler(engine, engineArgs, srcDir, projectId, sourceSearchEnv);
      } catch (err2) {
        return {
          success: false, parsedLog: [],
          log: `No LaTeX compiler found (tried latexmk, ${engine}). Run "npm run doctor" in backend/ for setup help.\n${err2.message}`,
        };
      }
    }
  }

  const pdfPath = path.join(outDir, `${fileBase}.pdf`);
  const logPath = path.join(outDir, `${fileBase}.log`);

  // latexmk normally converges references itself. Recover from a stale
  // dependency database only when the log says a mapping is unresolved while
  // the current .aux already contains that exact mapping. One forced pass is
  // sufficient and avoids slowing down documents with genuinely missing keys.
  if (usedLatexmk && !selectedScope && !result.timedOut) {
    const auxPath = path.join(outDir, `${fileBase}.aux`);
    try {
      const currentLog = fs.readFileSync(logPath, 'utf8');
      const currentAux = fs.readFileSync(auxPath, 'utf8');
      if (needsReferenceConvergence(currentLog, currentAux)) {
        result = await runCompiler('latexmk', ['-g', ...latexmkArgs], srcDir, projectId, sourceSearchEnv);
      }
    } catch {
      // A missing log/aux is handled by the normal error and PDF checks below.
    }
  }

  // MiKTeX installs a missing font package in the middle of a compile but
  // only rebuilds its font maps afterwards, so that compile embeds blurry
  // 600 dpi bitmap (PK) fonts. The log names them (".../sfrm1000.600pk>").
  // Refresh the maps and rebuild once; never twice for the same document in
  // one server run, because a few fonts genuinely exist only as bitmaps.
  if (usedLatexmk && !result.timedOut && !draft) {
    const key = `${projectId}:${compileTarget}`;
    try {
      const currentLog = fs.readFileSync(logPath, 'utf8');
      if (/\.\d{3,4}pk>/.test(currentLog) && !bitmapFontRetries.has(key) && whichTool('initexmf')) {
        bitmapFontRetries.add(key);
        await runTool('initexmf', ['--mkmaps'], { timeout: 120000 }).catch(() => {});
        result = await runCompiler('latexmk', ['-g', ...latexmkArgs], srcDir, projectId, sourceSearchEnv);
      }
    } catch {
      // No log: the normal error and PDF checks below report it.
    }
  }

  const stopped = result?.cancelled || stoppedProjects.has(projectId);
  let logContent = result.output;
  if (!stopped && fs.existsSync(logPath)) {
    // Read before the folder is put back: after a timeout this log shows
    // where the run hung.
    try { logContent = fs.readFileSync(logPath, 'utf-8'); } catch { /* keep stdout */ }
  }

  if (stopped || result.timedOut) {
    // The engine was killed, so the files it was writing are empty or cut
    // short. The folder goes back to what it was before this compile: the
    // next compile then runs as usual and the last finished PDF stays.
    // The kill sweep (PowerShell) runs asynchronously and the engine holds
    // its files until it is gone, so wait it out first.
    await waitForKills(projectId);
    await restoreBuild(outDir, isMainBuild);
  } else {
    discardSavedBuild(outDir);
  }

  // Stopped with the Stop button: the half-written build is not reported.
  if (stopped) {
    return { success: false, cancelled: true, log: 'Compile stopped.', parsedLog: [] };
  }

  const parsedLog = parseLatexLog(logContent, { rootDirs: [srcDir, outDir] });
  // Messages about the generated copy are about the main document: same
  // text, same lines (see DRAFT_PREFIX).
  if (wrapperName) {
    for (const entry of parsedLog) if (entry.file === wrapperName) entry.file = file;
  }
  // BibTeX/Biber failures are only in <jobname>.blg (or, for a missing .bib,
  // in latexmk's output); LaTeX's log just shows undefined citations.
  if (usedLatexmk && !result.timedOut) {
    const bibEntries = parseLatexmkBibMessages(result.output);
    const blgPath = path.join(outDir, `${fileBase}.blg`);
    if (bibLogIsCurrent(result.output) && fs.existsSync(blgPath)) {
      try {
        bibEntries.push(...parseBibLog(fs.readFileSync(blgPath, 'utf-8'), {
          rootDirs: [srcDir, outDir],
          searchDirs: [path.dirname(absTarget), srcDir],
        }));
      } catch { /* unreadable .blg: the LaTeX log still stands */ }
    }
    parsedLog.unshift(...bibEntries.filter((e) => e.type === 'error'));
    parsedLog.push(...bibEntries.filter((e) => e.type !== 'error'));
    // Remember a bibliography error for the next build's -f (see latexmkArgs).
    if (bibEntries.some((e) => e.type === 'error')) bibErrorBuilds.add(`${outDir}|${compileTarget}`);
    else bibErrorBuilds.delete(`${outDir}|${compileTarget}`);
  }
  if (result.timedOut) {
    parsedLog.unshift({
      type: 'error', line: null,
      message: `Compilation timed out after ${Math.round(LATEX_TIMEOUT / 1000)}s and was stopped. Check for infinite loops or missing packages.`,
    });
  }

  // Success = we produced a PDF and the log shows no errors.
  // Deliberately NOT keyed on exit code: latexmk/pdflatex exit non-zero for
  // recoverable issues (stale bibtex state, font warnings) while still
  // emitting a perfectly good PDF.
  const pdfExists = fs.existsSync(pdfPath);
  const hasErrors = parsedLog.some((e) => e.type === 'error');
  const success = pdfExists && !result.timedOut && !hasErrors;

  return {
    success,
    timedOut: result.timedOut,
    // Even on error, an older/partial PDF may exist and is worth showing
    pdfFile: pdfExists ? `${fileBase}.pdf` : null,
    log: logContent,
    parsedLog,
    draft,
    scope: selectedScope ? {
      id: selectedScope.id,
      path: selectedScope.path,
      label: selectedScope.label,
      kind: selectedScope.kind,
    } : null,
    scopeWarnings,
  };
}

/** Absolute path of a project's compiled PDF (or null if never compiled). */
export function getOutputPdfPath(projectId, mainFile = 'main.tex', { draft = false, scope = null } = {}) {
  const outputDir = getCompileOutputDir(projectId, { draft, scope });
  const pdfPath = path.join(outputDir, `${jobBase(mainFile)}.pdf`);
  return fs.existsSync(pdfPath) ? pdfPath : null;
}

/** Remove a project's build directory (project deletion / clean rebuild). */
export function cleanBuild(projectId) {
  fs.rmSync(buildPath(projectId), { recursive: true, force: true });
}
