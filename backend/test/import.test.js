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
  const { accepted, skipped, otherFiles } = await selectProjectFiles(readZipEntries(zip));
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
  const { accepted, skipped } = await selectProjectFiles(readZipEntries(zip));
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
  const { accepted, skipped } = await selectProjectFiles(readZipEntries(zip));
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

// ---------------------------------------------------------------------------
// QA round 7
// ---------------------------------------------------------------------------

test('names in a zip that are UTF-8 without the UTF-8 mark are read as UTF-8', async () => {
  const names = ['figures/\u00dcbersicht.png', 'chapitres/introducci\u00f3n.tex', '\u56fe/\u7ae0.tex', 'main.tex'];
  const zip = await makeZip(Object.fromEntries(names.map((name) => [name, name.endsWith('.png') ? PNG : doc()])));
  // Clear the "names are UTF-8" bit of every entry, as the macOS Finder writes them.
  let marked = 0;
  for (let at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); at !== -1; at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) {
    const flags = zip.readUInt16LE(at + 8);
    if (flags & 0x800) marked += 1;
    zip.writeUInt16LE(flags & ~0x800, at + 8);
  }
  assert.ok(marked >= 3, 'the test zip had marked names to begin with');
  assert.deepEqual(readZipEntries(zip).map((entry) => entry.path).sort(), [...names].sort());

  // Bytes that are not UTF-8 still come through as a legacy code page.
  const legacy = await makeZip({ 'cafe.tex': doc() });
  const at = legacy.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  legacy[at + 46 + 3] = 0xe9; // "caf" + 0xE9 (e acute in Latin-1), not valid UTF-8
  assert.equal(readZipEntries(legacy)[0].path, 'caf\u00e9.tex');
});

test('a zip with a file and a folder of the same name keeps one and reports the other', async () => {
  const entry = (name) => ({ path: name, size: 10, read: () => Buffer.from(doc()) });
  for (const order of [['main.tex', 'a.tex', 'a.tex/b.tex'], ['main.tex', 'a.tex/b.tex', 'a.tex'], ['main.tex', 'A.tex/b.tex', 'a.tex']]) {
    const { accepted, skipped } = await selectProjectFiles(order.map(entry));
    assert.equal(accepted.length, 2, JSON.stringify(accepted.map((file) => file.path)));
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].reason, 'a file and a folder have the same name');
  }
});

test('a zip name that is not UTF-8 is read in the zip code page', async () => {
  const { legacyEntryName } = await import('../src/services/projectImport.js');
  assert.equal(legacyEntryName(Buffer.from([0x9a, 0x62, 0x65, 0x72, 0x2e, 0x74, 0x65, 0x78])), '\u00dcber.tex');
  assert.equal(legacyEntryName(Buffer.from([0x63, 0x61, 0x66, 0x82, 0x2e, 0x74, 0x65, 0x78])), 'caf\u00e9.tex');
  assert.equal(legacyEntryName(Buffer.from('\u00dcbersicht.tex', 'utf8')), '\u00dcbersicht.tex'); // unmarked UTF-8 stays UTF-8
  assert.equal(legacyEntryName(Buffer.from([0x63, 0xe9])), 'c\u00e9'); // can be Latin-1: read as Latin-1
});

const bigEps = (megabytes) => `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n${'%'.repeat(megabytes * 1024 * 1024)}\nshowpage\n`;

test('a figure over the old 10 MB limit is kept', async () => {
  const zip = await makeZip({ 'main.tex': doc(), 'figs/fig15.eps': bigEps(11) });
  const { accepted, skipped, cleanup } = await selectProjectFiles(readZipEntries(zip));
  assert.deepEqual(skipped, []);
  const figure = accepted.find((f) => f.path === 'figs/fig15.eps');
  assert.ok(figure.size > 11 * 1024 * 1024);
  assert.ok(figure.buffer, 'under the memory threshold it is held in memory');
  await cleanup();
});

test('a large figure is unpacked to disk, not held in memory, from a zip buffer or a zip file', async () => {
  const zip = await makeZip({ 'main.tex': doc(), 'figs/fig15.eps': bigEps(2), 'figs/stored.eps': bigEps(1) });
  const zipFile = path.join(process.env.DATA_DIR, 'big.zip');
  fs.writeFileSync(zipFile, zip);
  for (const source of [zip, { filePath: zipFile }]) {
    const { accepted, skipped, cleanup } = await selectProjectFiles(readZipEntries(source), { memoryBytes: 512 * 1024 });
    assert.deepEqual(skipped, []);
    const figure = accepted.find((f) => f.path === 'figs/fig15.eps');
    assert.equal(figure.buffer, undefined);
    assert.equal(fs.statSync(figure.source).size, figure.size);
    assert.equal(fs.readFileSync(figure.source).subarray(0, 10).toString(), '%!PS-Adobe');
    assert.ok(accepted.find((f) => f.path === 'main.tex').buffer, 'text stays in memory');
    await cleanup();
    assert.equal(fs.existsSync(figure.source), false, 'the unpacked copy is removed');
  }
});

test('a large figure with the wrong content is reported, and its temporary copy removed', async () => {
  const zip = await makeZip({ 'main.tex': doc(), 'figs/fake.eps': Buffer.alloc(2 * 1024 * 1024, 1) });
  const { accepted, skipped, cleanup } = await selectProjectFiles(readZipEntries(zip), { memoryBytes: 1024 });
  assert.deepEqual(accepted.map((f) => f.path), ['main.tex']);
  assert.equal(skipped[0].kind, 'other');
  assert.match(skipped[0].reason, /do not match/);
  await cleanup();
});

test('a zip file that lies about a large entry stops at the declared size', async () => {
  const zip = await makeZip({ 'main.tex': doc(), 'figs/fig.eps': bigEps(2) });
  // Declare 1000 bytes for the figure in the central directory.
  for (let p = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); p !== -1; p = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), p + 4)) {
    if (zip.subarray(p + 46, p + 46 + 12).toString() === 'figs/fig.eps') zip.writeUInt32LE(1000, p + 24);
  }
  const { accepted, skipped, cleanup } = await selectProjectFiles(readZipEntries(zip), { memoryBytes: 100 });
  assert.deepEqual(accepted.map((f) => f.path), ['main.tex']);
  assert.match(skipped[0].reason, /damaged/);
  await cleanup();
});
