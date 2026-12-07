/**
 * Unit tests for project import (zip reading, file selection, detection).
 *   node --test test/import.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import archiver from 'archiver';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-import-unit-'));
const {
  readZipEntries, selectProjectFiles, detectMainFile, detectCompiler, parseGithubSource,
} = await import('../src/services/projectImport.js');

export function makeZip(files, { store = false } = {}) {
  return new Promise((resolve, reject) => {
    const archive = archiver('zip', { store, zlib: { level: 9 } });
    const chunks = [];
    archive.on('data', (c) => chunks.push(c));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
    for (const [name, content] of Object.entries(files)) archive.append(content, { name });
    archive.finalize();
  });
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const doc = (body = 'Hi', pre = '') => `${pre}\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;

test('readZipEntries reads stored and deflated zips', async () => {
  for (const store of [false, true]) {
    const zip = await makeZip({ 'paper/main.tex': doc('x'.repeat(5000)), 'paper/fig/a.png': PNG }, { store });
    const entries = readZipEntries(zip);
    assert.deepEqual(entries.map((e) => e.path).sort(), ['paper/fig/a.png', 'paper/main.tex']);
    const tex = entries.find((e) => e.path.endsWith('.tex'));
    assert.match(tex.read().toString(), /x{5000}/);
  }
  assert.throws(() => readZipEntries(Buffer.from('not a zip at all, just some text here')), /not a valid \.zip/);
});

test('a zip that lies about its sizes cannot inflate past them', async () => {
  const zip = await makeZip({ 'bomb.tex': 'A'.repeat(1_000_000) });
  // Shrink the declared size in the central directory: inflating must stop there.
  const cd = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  zip.writeUInt32LE(100, cd + 24);
  const [entry] = readZipEntries(zip);
  assert.equal(entry.size, 100);
  assert.throws(() => entry.read());
});

test('selectProjectFiles strips one wrapper folder and skips what TexOwl does not accept', async () => {
  const zip = await makeZip({
    'repo-main/main.tex': doc(),
    'repo-main/refs.bib': '@book{a, title={T}}',
    'repo-main/figs/plot.png': PNG,
    'repo-main/figs/fake.png': 'not an image',
    'repo-main/figs/vector.svg': '<svg/>',
    'repo-main/main.aux': 'build artifact',
    'repo-main/build.sh': 'make',
    'repo-main/LICENSE': 'MIT',
    'repo-main/.DS_Store': 'mac noise',
    '__MACOSX/repo-main/._main.tex': 'mac noise',
    'repo-main/../escape.tex': 'nope',
  });
  const { accepted, skipped, otherFiles } = selectProjectFiles(readZipEntries(zip));
  assert.equal(otherFiles, 2, 'scripts and licences are counted, not listed');
  assert.deepEqual(accepted.map((f) => f.path).sort(), ['figs/plot.png', 'main.tex', 'refs.bib']);
  const reasons = Object.fromEntries(skipped.map((s) => [s.path, s.reason]));
  assert.match(reasons['figs/fake.png'], /do not match/);
  assert.equal(reasons['figs/vector.svg'], 'file type not supported');
  assert.ok(Object.keys(reasons).some((p) => p.includes('..')), 'path escape is reported, not written');
  assert.ok(!('main.aux' in reasons) && !('.DS_Store' in reasons), 'build files and OS noise are skipped quietly');
});

test('EPS figures are kept when their content really is PostScript', async () => {
  const dosEps = Buffer.concat([Buffer.from([0xc5, 0xd0, 0xd3, 0xc6]), Buffer.alloc(28)]);
  const zip = await makeZip({
    'main.tex': doc(),
    'figs/plot.eps': '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\nshowpage\n',
    'figs/preview.eps': dosEps,
    'figs/renamed.eps': PNG,
  });
  const { accepted, skipped } = selectProjectFiles(readZipEntries(zip));
  assert.deepEqual(accepted.map((f) => f.path).sort(), ['figs/plot.eps', 'figs/preview.eps', 'main.tex']);
  assert.deepEqual(skipped.map((s) => s.path), ['figs/renamed.eps']);
  assert.match(skipped[0].reason, /do not match/);
});

test('data, figure code, Lua and fonts that LaTeX reads are kept', async () => {
  const ttf = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(28)]);
  const otf = Buffer.concat([Buffer.from('OTTO', 'latin1'), Buffer.alloc(28)]);
  const zip = await makeZip({
    'main.tex': doc(),
    'data/results.csv': 'x,y\n1,2\n',
    'data/series.dat': '1 2\n',
    'data/table.tsv': 'a\tb\n',
    'figs/plot.tikz': '\\begin{tikzpicture}\\end{tikzpicture}',
    'figs/plot.pgf': '% matplotlib pgf export',
    'figs/drawing.pdf_tex': '\\begingroup\\endgroup',
    'scripts/helpers.lua': 'return {}',
    'main.xmpdata': '\\Title{T}',
    'fonts/Body.ttf': ttf,
    'fonts/Head.otf': otf,
    'fonts/fake.ttf': 'not a font',
    'figs/vector.svg': '<svg/>',
  });
  const { accepted, skipped } = selectProjectFiles(readZipEntries(zip));
  assert.deepEqual(accepted.map((f) => f.path).sort(), [
    'data/results.csv', 'data/series.dat', 'data/table.tsv', 'figs/drawing.pdf_tex', 'figs/plot.pgf',
    'figs/plot.tikz', 'fonts/Body.ttf', 'fonts/Head.otf', 'main.tex', 'main.xmpdata', 'scripts/helpers.lua',
  ]);
  const reasons = Object.fromEntries(skipped.map((s) => [s.path, s.reason]));
  assert.match(reasons['fonts/fake.ttf'], /do not match/);
  assert.equal(reasons['figs/vector.svg'], 'file type not supported', 'SVG stays out: it is an active web format');
});

test('detectMainFile prefers a full document, then main.tex, then the shallowest', () => {
  const f = (p, text) => ({ path: p, buffer: Buffer.from(text) });
  assert.equal(detectMainFile([f('chapters/intro.tex', 'Intro'), f('thesis.tex', doc())]), 'thesis.tex');
  assert.equal(detectMainFile([f('paper.tex', doc()), f('main.tex', doc())]), 'main.tex');
  assert.equal(detectMainFile([f('a/b/deep.tex', doc()), f('src/top.tex', doc())]), 'src/top.tex');
  assert.equal(detectMainFile([f('x.tex', '% \\documentclass{article}\n\\begin{document}')]), 'x.tex');
  assert.equal(detectMainFile([f('refs.bib', '')]), null);
});

test('detectCompiler reads magic comments and engine-specific packages', () => {
  const f = (text) => [{ path: 'main.tex', buffer: Buffer.from(text) }];
  assert.equal(detectCompiler(f(doc()), 'main.tex'), 'pdflatex');
  assert.equal(detectCompiler(f(doc('', '% !TEX program = lualatex\n')), 'main.tex'), 'lualatex');
  assert.equal(detectCompiler(f(doc('', '% !TeX TS-program = XeLaTeX\n')), 'main.tex'), 'xelatex');
  assert.equal(detectCompiler(f(doc('', '\\usepackage{fontspec}\n')), 'main.tex'), 'xelatex');
  assert.equal(detectCompiler(f(doc('', '% \\usepackage{fontspec}\n')), 'main.tex'), 'pdflatex');
});

test('parseGithubSource accepts common GitHub forms and nothing else', () => {
  assert.deepEqual(parseGithubSource('https://github.com/octo/paper'), {
    owner: 'octo', repo: 'paper', ref: null, subdir: null, url: 'https://github.com/octo/paper.git',
  });
  assert.equal(parseGithubSource('github.com/octo/paper.git').repo, 'paper');
  assert.equal(parseGithubSource('git@github.com:octo/paper.git').owner, 'octo');
  assert.equal(parseGithubSource('octo/paper').url, 'https://github.com/octo/paper.git');
  const tree = parseGithubSource('https://github.com/octo/paper/tree/dev/thesis/latex');
  assert.equal(tree.ref, 'dev');
  assert.equal(tree.subdir, 'thesis/latex');
  assert.equal(parseGithubSource('https://github.com/octo/paper', ' main ').ref, 'main');
  for (const bad of ['', 'https://gitlab.com/octo/paper', 'octo', 'octo/..', '-x/paper', 'https://evil.com/github.com/a/b']) {
    assert.throws(() => parseGithubSource(bad), (e) => e.status === 400, bad);
  }
  assert.throws(() => parseGithubSource('octo/paper', '--upload-pack=x'), /branch/);
  assert.throws(() => parseGithubSource('https://github.com/octo/paper/tree/main/../../etc'), /Folder/);
});
