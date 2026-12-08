/**
 * Compile-log parsing against real MiKTeX/latexmk/BibTeX/Biber output.
 *   node --test test/logs.test.js
 *
 * Fixtures in test/fixtures/logs are real logs from small documents built
 * with `latexmk -pdf -interaction=nonstopmode -file-line-error -outdir=...`.
 * User paths were replaced by same-length placeholders, so TeX's 79-column
 * line wrapping is unchanged. Named *.log.txt because *.log is gitignored.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseLatexLog } from '../src/utils/parseLatexLog.js';
import { parseBibLog, bibLogIsCurrent, parseLatexmkBibMessages } from '../src/utils/parseBibLog.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'logs');
const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

// The redacted folder each fixture document was compiled in.
const ROOT = `C:/Users/user0/Documents/texowl-tests/${'p'.repeat(67)}/logs-fixtures`;
const dirsFor = (name) => [`${ROOT}/${name}`, `${ROOT}/${name}/build`];
const latex = (name) => parseLatexLog(fixture(`${name}.log.txt`), { rootDirs: dirsFor(name) });
const bib = (name) => parseBibLog(fixture(`${name}.blg.txt`), { rootDirs: dirsFor(name) });
const errors = (entries) => entries.filter((e) => e.type === 'error');
const warnings = (entries) => entries.filter((e) => e.type === 'warning');

// --- LaTeX log: fatal errors -----------------------------------------------

test('missing \\input file gets the line of the following Emergency stop', () => {
  assert.deepEqual(latex('input-missing'), [{
    type: 'error', file: 'main.tex', line: 4,
    message: "LaTeX Error: File `nonexistent-file.tex' not found.",
  }]);
});

test('missing \\input file without -file-line-error (classic "! Emergency stop.")', () => {
  assert.deepEqual(latex('input-missing-classic'), [{
    type: 'error', file: 'main.tex', line: 4,
    message: "LaTeX Error: File `nonexistent-file.tex' not found.",
  }]);
});

test('\\read in nonstop mode keeps the *** explanation', () => {
  assert.deepEqual(latex('read-terminal'), [{
    type: 'error', file: 'main.tex', line: 4,
    message: 'Emergency stop: cannot \\read from terminal in nonstop modes.',
  }]);
});

test('a document without \\end{document} says why the job was aborted', () => {
  assert.deepEqual(latex('no-end'), [{
    type: 'error', file: null, line: null,
    message: 'Emergency stop: job aborted, no legal \\end found.',
  }]);
});

test('Emergency stop is kept when the previous error already has a line', () => {
  const log = [
    '(./main.tex',
    './main.tex:3: Undefined control sequence.',
    'l.3 \\foo',
    '',
    './main.tex:7: Emergency stop.',
    '<*> main.tex',
    '*** (job aborted, no legal \\end found)',
    ')',
  ].join('\n');
  assert.deepEqual(parseLatexLog(log).map((e) => [e.line, e.message]), [
    [3, 'Undefined control sequence.'],
    [7, 'Emergency stop: job aborted, no legal \\end found.'],
  ]);
});

test('a classic error does not borrow the l.N context of the next error', () => {
  const log = [
    '(./main.tex',
    '! Package foo Error: Something broke.',
    '',
    '! Undefined control sequence.',
    'l.9 \\bar',
    ')',
  ].join('\n');
  assert.deepEqual(parseLatexLog(log).map((e) => [e.line, e.message]), [
    [null, 'Package foo Error: Something broke.'],
    [9, 'Undefined control sequence.'],
  ]);
});

test('an empty document body ("No pages of output.") is an error on the main file', () => {
  const expected = [{
    type: 'error', file: 'main.tex', line: null,
    message: 'The document produced no pages: there is nothing between \\begin{document} and \\end{document} yet.',
  }];
  assert.deepEqual(latex('empty-doc'), expected);
  // main.tex \input's an empty chapter: still attributed to the main file
  assert.deepEqual(latex('empty-chapter'), expected);
});

test('"No pages of output." from a generated draft/partial wrapper has no file', () => {
  const log = ['(./__texowl_draft__.tex', '(./chapters/a.tex)', ')', 'No pages of output.'].join('\n');
  assert.deepEqual(parseLatexLog(log).map((e) => [e.file, e.line]), [[null, null]]);
  const plain = ['(./thesis.tex', ')', 'No pages of output.'].join('\n');
  assert.deepEqual(parseLatexLog(plain).map((e) => [e.file, e.line]), [['thesis.tex', null]]);
});

test('BibTeX failures leave only citation warnings in the LaTeX log', () => {
  const entries = latex('bib-malformed');
  assert.equal(errors(entries).length, 0);
  assert.ok(warnings(entries).some((e) => /Citation `broken' on page 1 undefined/.test(e.message)));
});

// --- BibTeX ----------------------------------------------------------------

test('BibTeX: unterminated entry points at the .bib line', () => {
  const entries = bib('bib-malformed');
  assert.deepEqual(errors(entries), [{
    type: 'error', file: 'refs.bib', line: 5, message: 'BibTeX: Illegal end of database file',
  }]);
  assert.ok(warnings(entries).some((e) => e.message === 'BibTeX: empty title in broken'));
});

test('BibTeX: "I was expecting a `,\' or a `}\'" in a .bib inside a subfolder', () => {
  assert.deepEqual(errors(bib('bib-subdir')), [{
    type: 'error', file: 'bib/refs.bib', line: 2, message: "BibTeX: I was expecting a `,' or a `}'",
  }]);
});

test('BibTeX: repeated entry names the key', () => {
  const entries = bib('bib-repeat');
  assert.deepEqual(errors(entries), [{
    type: 'error', file: 'refs.bib', line: 2, message: "BibTeX: Repeated entry 'dup'",
  }]);
  assert.deepEqual(warnings(entries).map((e) => e.message), [
    'BibTeX: I didn\'t find a database entry for "missingkey"',
    'BibTeX: empty journal in nojournal',
  ]);
});

test('BibTeX: database file that cannot be opened (location in .aux is not linked)', () => {
  assert.deepEqual(errors(bib('bib-nofile')), [{
    type: 'error', file: null, line: null, message: "BibTeX: I couldn't open database file nofile.bib",
  }]);
});

test('BibTeX: no \\bibdata / no \\bibstyle are errors, no \\citation is a warning', () => {
  assert.deepEqual(bib('bib-nodata')[0], {
    type: 'error', file: null, line: null, message: 'BibTeX: I found no \\bibdata command',
  });
  assert.deepEqual(bib('bib-nostyle'), [{
    type: 'error', file: null, line: null, message: 'BibTeX: I found no \\bibstyle command',
  }]);
  // latexmk itself treats a document that cites nothing yet as a success
  assert.deepEqual(bib('bib-nocite'), [{
    type: 'warning', file: null, line: null, message: 'BibTeX: I found no \\citation commands',
  }]);
});

test('BibTeX: warning with its location on the next line', () => {
  const blg = [
    'This is BibTeX, Version 0.99e',
    'Database file #1: refs.bib',
    'Warning--I\'m ignoring good\'s extra "title" field',
    '--line 3 of file refs.bib',
  ].join('\n');
  assert.deepEqual(parseBibLog(blg), [{
    type: 'warning', file: 'refs.bib', line: 3, message: 'BibTeX: I\'m ignoring good\'s extra "title" field',
  }]);
});

test('BibTeX: errors we cannot read still fail the compile', () => {
  const blg = ['This is BibTeX, Version 0.99e', 'Something new and unexpected', '(There were 2 error messages)'].join('\n');
  assert.deepEqual(errors(parseBibLog(blg)).map((e) => e.message), [
    'BibTeX reported 2 error(s); see the .blg file in the build folder for details.',
  ]);
});

test('BibTeX: a .bib found through the search path is reported relative to the project', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-bib-'));
  try {
    fs.mkdirSync(path.join(project, 'thesis'));
    fs.writeFileSync(path.join(project, 'thesis', 'refs.bib'), '@article{dup}\n@article{dup}\n');
    const entries = parseBibLog(fixture('bib-repeat.blg.txt'), {
      rootDirs: [project, path.join(project, 'build')],
      searchDirs: [path.join(project, 'thesis'), project],
    });
    assert.equal(errors(entries)[0].file, 'thesis/refs.bib');
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

// --- Biber -----------------------------------------------------------------

test('Biber: syntax error in the temporary .utf8 copy maps back to the .bib', () => {
  assert.deepEqual(bib('biber-malformed'), [{
    type: 'error', file: 'refs.bib', line: 6,
    message: 'Biber: syntax error: at end of input, expected one of: number, name (entry type, key, field, or macro name) or quoted string ({...} or "...")',
  }]);
  assert.deepEqual(bib('biber-comma'), [{
    type: 'error', file: 'bib/refs.bib', line: 4,
    message: 'Biber: syntax error: found "title", expected end of entry ("}" or ")") (skipping to next "@")',
  }]);
});

test('Biber: older "refs.bib_1234.utf8" temporary names', () => {
  const blg = [
    'INFO - This is Biber 2.12',
    "INFO - Found BibTeX data source 'C:/work/thesis/bib/refs.bib'",
    'ERROR - BibTeX subsystem: C:\\Users\\x\\AppData\\Local\\Temp\\par-123\\cache-abc\\refs.bib_4567.utf8, line 12, syntax error: found "}", expected ","',
    'WARN - BibTeX subsystem: /tmp/biber_tmp_x/refs.bib_4567.utf8, line 20, warning: 1 characters of junk seen at toplevel',
    'INFO - ERRORS: 1',
  ].join('\n');
  assert.deepEqual(parseBibLog(blg, { rootDirs: ['C:/work/thesis'] }), [
    { type: 'error', file: 'bib/refs.bib', line: 12, message: 'Biber: syntax error: found "}", expected ","' },
    { type: 'warning', file: 'bib/refs.bib', line: 20, message: 'Biber: warning: 1 characters of junk seen at toplevel' },
  ]);
});

test('Biber: missing .bib file', () => {
  assert.deepEqual(bib('biber-nofile'), [{
    type: 'error', file: null, line: null, message: "Biber: Cannot find 'nofile.bib'!",
  }]);
});

test('Biber: WARN lines are warnings, with the file when Biber names one', () => {
  assert.deepEqual(bib('biber-subdir'), [
    { type: 'warning', file: 'bib/refs.bib', line: null, message: "Biber: Duplicate entry key: 'dup' in file 'bib/refs.bib', skipping ..." },
    { type: 'warning', file: null, line: null, message: "Biber: I didn't find a database entry for 'missingkey' (section 0)" },
  ]);
});

// --- latexmk output --------------------------------------------------------

test('the .blg is read only when this compile ran BibTeX/Biber or it failed unchanged', () => {
  assert.equal(bibLogIsCurrent(fixture('bib-malformed.latexmk.txt')), true); // ran bibtex
  // "Nothing to do": bibtex failed before and its inputs have not changed
  assert.equal(bibLogIsCurrent(fixture('bib-subdir-rerun.latexmk.txt')), true);
  assert.equal(bibLogIsCurrent(fixture('bib-nofile.latexmk.txt')), false); // vetoed
  assert.equal(bibLogIsCurrent(''), false);
});

test('latexmk skipping BibTeX/Biber because a .bib is missing is an error', () => {
  const expected = [{
    type: 'error', file: null, line: null,
    message: "Bibliography file 'nofile.bib' not found, so the bibliography was not built.",
  }];
  assert.deepEqual(parseLatexmkBibMessages(fixture('bib-nofile.latexmk.txt')), expected);
  assert.deepEqual(parseLatexmkBibMessages(fixture('biber-nofile.latexmk.txt')), expected);
  assert.deepEqual(parseLatexmkBibMessages(fixture('bib-malformed.latexmk.txt')), []);
});

test('LuaTeX wraps a long error line after 80 characters: the file is still found', () => {
  const root = 'C:/Users/someone/AppData/Roaming/org.matily.texowl/projects/0a9e7dac-82f0-428d-93d0-904e9ff8d8e1';
  const error = `${root}/chapters/intro.tex:3: Undefined control sequence.`;
  const wrapped = [error.slice(0, 80), error.slice(80, 160), error.slice(160)].filter(Boolean);
  assert.equal(wrapped[0].length, 80);
  const log = ['This is LuaHBTeX', ...wrapped, 'l.3 Bad \\undefinedcmd', '                    here.', ''].join('\n');
  assert.deepEqual(
    parseLatexLog(log, { rootDirs: [root] }).map((e) => [e.file, e.line, e.message]),
    [['chapters/intro.tex', 3, 'Undefined control sequence.']],
  );
});
