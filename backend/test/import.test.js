/**
 * Unit tests for project import (zip reading, file selection, detection).
 *   node --test test/import.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import archiver from 'archiver';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-import-unit-'));
const {
  readZipEntries, selectProjectFiles, detectMainFile, detectCompiler, parseGithubSource, importUpload,
} = await import('../src/services/projectImport.js');
const { projectPath } = await import('../src/config/paths.js');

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

// ---------------------------------------------------------------------------
// 1.0.4: memory use of large imports
// ---------------------------------------------------------------------------

/** A zip written byte by byte, so an entry can declare sizes no zip tool writes. */
function rawZip(entries) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, method = 0, data, size } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, data);
    directory.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cd = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('an entry whose compressed size cannot fit its size is refused before its data is read', async () => {
  const padding = Buffer.alloc(4 * 1024 * 1024);
  const crafted = [
    // Stored: the data is the file, so 4 MB of it cannot be a 10-byte file.
    { name: 'stored.tex', data: padding, size: 10 },
    // Deflate: a valid stream for 10 bytes, then 4 MB an inflater would ignore.
    { name: 'deflated.tex', method: 8, data: Buffer.concat([zlib.deflateRawSync(Buffer.from('0123456789')), padding]), size: 10 },
  ];
  const withMain = path.join(process.env.DATA_DIR, 'crafted-with-main.zip');
  fs.writeFileSync(withMain, rawZip([{ name: 'main.tex', data: Buffer.from(doc()), size: Buffer.byteLength(doc()) }, ...crafted]));
  const onlyCrafted = path.join(process.env.DATA_DIR, 'crafted.zip');
  fs.writeFileSync(onlyCrafted, rawZip(crafted));

  // The largest single read from a zip file: the crafted entries must not be read at all.
  const realReadSync = fs.readSync;
  let largest = 0;
  fs.readSync = (fd, buffer, offset, length, position) => {
    largest = Math.max(largest, length);
    return realReadSync(fd, buffer, offset, length, position);
  };
  try {
    const { accepted, skipped, cleanup } = await selectProjectFiles(readZipEntries({ filePath: withMain }));
    await cleanup();
    assert.deepEqual(accepted.map((f) => f.path), ['main.tex']);
    assert.deepEqual(skipped.map((s) => s.path).sort(), ['deflated.tex', 'stored.tex']);
    for (const item of skipped) assert.match(item.reason, /damaged/);

    // With nothing else in the zip, the import fails cleanly with a clear message.
    const failure = await importUpload({ fileName: 'crafted.zip', filePath: onlyCrafted }).then(() => null, (e) => e);
    assert.ok(failure, 'the import must fail');
    assert.equal(failure.status, 400);
    assert.match(failure.message, /Nothing could be imported/);
    assert.match(failure.message, /damaged \(stored\.tex\)/);
  } finally {
    fs.readSync = realReadSync;
  }
  assert.ok(largest < 1024 * 1024, `read ${largest} bytes at once`);

  // A real entry, stored or deflated, still passes the check.
  for (const store of [false, true]) {
    const entries = readZipEntries(await makeZip({ 'main.tex': doc('y'.repeat(3000)) }, { store }));
    assert.match(entries[0].read().toString(), /y{3000}/);
  }
});

test('once the memory budget is used, small files are unpacked to disk and still imported whole', async () => {
  const files = {};
  for (let i = 1; i <= 6; i += 1) files[`chapters/c${i}.tex`] = `Chapter ${i}\n${'x'.repeat(20000)}\n`;
  files['figs/a.png'] = PNG;
  files['main.tex'] = doc(`\\input{chapters/c1}\n${'z'.repeat(15000)}`, '% !TEX program = lualatex\n');
  const zip = await makeZip(files);
  const expected = (name) => (Buffer.isBuffer(files[name]) ? files[name] : Buffer.from(files[name]));

  const { accepted, skipped, cleanup } = await selectProjectFiles(readZipEntries(zip), { memoryBudget: 50000 });
  try {
    assert.deepEqual(skipped, []);
    assert.deepEqual(accepted.map((f) => f.path).sort(), Object.keys(files).sort());
    const inMemory = accepted.filter((f) => f.buffer);
    const onDisk = accepted.filter((f) => f.source);
    assert.ok(inMemory.length > 0 && onDisk.length > 0, 'some files in memory, the rest on disk');
    assert.ok(inMemory.reduce((sum, f) => sum + f.size, 0) <= 50000, 'memory stays within the budget');
    assert.ok(onDisk.some((f) => f.path === 'main.tex'), 'the main document is one of the files on disk');
    for (const f of accepted) assert.deepEqual(f.buffer || fs.readFileSync(f.source), expected(f.path), f.path);
    // The main document and its engine are found from the file on disk too.
    assert.equal(detectMainFile(accepted), 'main.tex');
    assert.equal(detectCompiler(accepted, 'main.tex'), 'lualatex');
  } finally {
    await cleanup();
  }
  for (const f of accepted.filter((file) => file.source)) assert.equal(fs.existsSync(f.source), false, 'temporary copies removed');

  // The whole import, with the budget set through the environment.
  const zipFile = path.join(process.env.DATA_DIR, 'budget.zip');
  fs.writeFileSync(zipFile, zip);
  process.env.TEXOWL_IMPORT_MEMORY_BYTES = '50000';
  let result;
  try {
    result = await importUpload({ fileName: 'budget.zip', filePath: zipFile });
  } finally {
    delete process.env.TEXOWL_IMPORT_MEMORY_BYTES;
  }
  assert.equal(result.imported, Object.keys(files).length);
  assert.equal(result.mainFile, 'main.tex');
  assert.equal(result.compiler, 'lualatex');
  for (const name of Object.keys(files)) {
    assert.deepEqual(fs.readFileSync(path.join(projectPath(result.project.id), ...name.split('/'))), expected(name), name);
  }
  const tempDir = path.join(process.env.DATA_DIR, 'import-temp');
  const leftovers = fs.existsSync(tempDir) ? fs.readdirSync(tempDir).filter((name) => name.startsWith('unpack-')) : [];
  assert.deepEqual(leftovers, [], 'no temporary files left after the import');
});
