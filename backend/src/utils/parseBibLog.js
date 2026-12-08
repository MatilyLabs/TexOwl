/**
 * Parse BibTeX and Biber transcripts (<jobname>.blg) into the same
 * {type, file, line, message} entries that parseLatexLog produces.
 *
 * LaTeX's own log only shows the consequences of a broken bibliography
 * ("Citation `x' undefined"); the cause is in the .blg.
 *
 * Options:
 *  - rootDirs: absolute folders whose prefix is stripped (as parseLatexLog).
 *  - searchDirs: absolute folders where BibTeX/Biber look for .bib files
 *    named relative to them (main document folder, project root). A name
 *    that exists there is reported relative to the project.
 */
import fs from 'fs';
import path from 'path';
import { makeRelativizer } from './parseLatexLog.js';

const toSlash = (p) => p.replace(/\\/g, '/');
const isAbsolute = (p) => /^([A-Za-z]:)?\//.test(toSlash(p));

function makeResolver({ rootDirs = [], searchDirs = [] } = {}) {
  const relative = makeRelativizer(rootDirs);
  return (name) => {
    if (!name) return null;
    const clean = name.trim().replace(/^["']|["']$/g, '');
    if (isAbsolute(clean)) return relative(clean);
    for (const dir of searchDirs.filter(Boolean)) {
      const candidate = path.join(dir, clean);
      try {
        if (fs.statSync(candidate).isFile()) return relative(candidate);
      } catch { /* not in this folder */ }
    }
    return relative(clean);
  };
}

// Only .bib locations are worth a link: an .aux or .bst line is generated
// or TeX's own file, not something the user edits.
const bibOnly = (file) => (file && /\.bib$/i.test(file) ? file : null);

function parseBibtex(lines, resolve) {
  const entries = [];
  let recognized = 0; // error messages we understood (whatever their type)
  let reportedErrors = 0;
  const location = (file, line) => {
    const resolved = bibOnly(resolve(file));
    return { file: resolved, line: resolved && line != null ? parseInt(line, 10) : null };
  };

  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i];
    let m;

    if ((m = text.match(/^\(There (?:was|were) (\d+) error messages?\)/))) {
      reportedErrors = parseInt(m[1], 10);
      continue;
    }

    if ((m = text.match(/^Warning--(.+)$/))) {
      // Some warnings put the location on the next line: "--line 3 of file x.bib"
      const next = (lines[i + 1] || '').match(/^--line (\d+) of file (.+?)\s*$/);
      const where = next ? location(next[2], next[1]) : { file: null, line: null };
      if (next) i += 1;
      entries.push({ type: 'warning', ...where, message: `BibTeX: ${m[1].trim()}` });
      continue;
    }

    // "<message>---line N of file F" and "<message>---while reading file F",
    // or the message alone with that location on the following line.
    let message = null;
    let where = { file: null, line: null };
    if ((m = text.match(/^(.+?)---line (\d+) of file (.+?)\s*$/))) {
      message = m[1];
      where = location(m[3], m[2]);
    } else if ((m = text.match(/^(.+?)---while reading file (.+?)\s*$/))) {
      message = m[1];
      where = location(m[2], null);
    } else if (/^Sorry---/.test(text) || /^I couldn't open (?:style|auxiliary) file/.test(text)) {
      message = text;
    } else if (text && !/^(?: : |---|--line )/.test(text)) {
      const next = (lines[i + 1] || '').match(/^---(?:line (\d+) of file (.+?)|while reading file (.+?))\s*$/);
      if (next) {
        message = text;
        where = location(next[2] || next[3], next[1] ?? null);
        i += 1;
      }
    }
    if (message == null) continue;
    message = message.trim();
    recognized += 1;

    // "I found no database files" only repeats an "I couldn't open
    // database file" error reported just before.
    if (/^I found no database files/.test(message)
      && entries.some((e) => /couldn't open database file/.test(e.message))) continue;

    if (/^Repeated entry/.test(message)) {
      const key = (lines[i + 1] || '').match(/^ : @\w+\s*[{(]\s*([^,\s]+)/);
      if (key) message = `Repeated entry '${key[1]}'`;
    }

    // A document that cites nothing yet is not broken (latexmk agrees).
    const type = /^I found no \\citation commands/.test(message) ? 'warning' : 'error';
    entries.push({ type, ...where, message: `BibTeX: ${message}` });
  }

  if (reportedErrors > recognized) {
    entries.push({
      type: 'error', file: null, line: null,
      message: `BibTeX reported ${reportedErrors} error(s); see the .blg file in the build folder for details.`,
    });
  }
  return entries;
}

function parseBiber(lines, resolve) {
  const entries = [];
  let source = null; // the .bib Biber is reading
  let recognized = 0;
  let reportedErrors = 0;

  // Biber parses a temporary UTF-8 copy of each .bib: "<hash>_<pid>.utf8"
  // or "refs.bib_1234.utf8". Point at the real file it was copied from.
  const resolveSource = (raw) => {
    const name = toSlash(raw.trim()).split('/').pop();
    if (/\.utf8$/i.test(name)) {
      const original = name.match(/^(.+\.bib)_\d+\.utf8$/i)?.[1];
      if (source && (!original || path.posix.basename(toSlash(source)) === original)) return resolve(source);
      return original ? resolve(original) : null;
    }
    return resolve(raw);
  };

  for (const text of lines) {
    const m = text.match(/^(?:\[\d+\]\s+[^>]*>\s+)?(INFO|WARN|ERROR|FATAL)\s+-\s+(.*)$/);
    if (!m) continue;
    const [, level, body] = m;
    let s;

    if (level === 'INFO') {
      if ((s = body.match(/^(?:Looking for \w+ file|Found \w+ data source) '(.+)'/))) source = s[1];
      else if ((s = body.match(/^ERRORS: (\d+)/))) reportedErrors = parseInt(s[1], 10);
      continue;
    }

    const type = level === 'WARN' ? 'warning' : 'error';
    if (type === 'error') recognized += 1;
    let file = null;
    let line = null;
    let message = body.trim();

    if ((s = message.match(/^BibTeX subsystem: (.+?), line (\d+), (.+)$/))) {
      file = bibOnly(resolveSource(s[1]));
      line = file ? parseInt(s[2], 10) : null;
      message = s[3].trim();
    } else if ((s = message.match(/ in file '([^']+)'/))) {
      file = bibOnly(resolve(s[1]));
    }
    entries.push({ type, file, line, message: `Biber: ${message}` });
  }

  if (reportedErrors > recognized) {
    entries.push({
      type: 'error', file: null, line: null,
      message: `Biber reported ${reportedErrors} error(s); see the .blg file in the build folder for details.`,
    });
  }
  return entries;
}

/** Parse a .blg written by BibTeX (or bibtex8/bibtexu) or Biber. */
export function parseBibLog(blgText, options = {}) {
  const lines = (blgText || '').replace(/\r\n?/g, '\n').split('\n');
  const resolve = makeResolver(options);
  const isBiber = lines.some((l) => /^(?:\[\d+\]\s+[^>]*>\s+)?INFO - This is Biber/.test(l));
  return isBiber ? parseBiber(lines, resolve) : parseBibtex(lines, resolve);
}

/**
 * Should this compile's .blg be read? latexmk output tells us whether BibTeX
 * or Biber ran in this compile, or was skipped only because nothing changed
 * since it failed (then the old .blg still describes the current problem).
 * Any other .blg is left over from an earlier, different run.
 */
export function bibLogIsCurrent(latexmkOutput) {
  const out = latexmkOutput || '';
  return /^Running '(?:bibtex|biber)\b/m.test(out)
    || /^\s*(?:bibtex|biber)\b[^\n]*: gave an error in previous invocation of latexmk/m.test(out);
}

/**
 * latexmk does not run BibTeX/Biber at all when a .bib file is missing
 * (so no .blg is written); it lists them under "Bib file(s) not found in
 * search path:". Report each as an error.
 */
export function parseLatexmkBibMessages(latexmkOutput) {
  const lines = (latexmkOutput || '').replace(/\r\n?/g, '\n').split('\n');
  const missing = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^Bib file\(s\) not found in search path:/.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j += 1) {
      missing.add(lines[j].trim());
    }
  }
  return [...missing].map((name) => ({
    type: 'error', file: null, line: null,
    message: `Bibliography file '${name}' not found, so the bibliography was not built.`,
  }));
}
