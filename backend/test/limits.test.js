/**
 * The size limits can be lowered with environment variables (a hosted version
 * does this); a file over the per-file limit is reported with its size, and
 * a project over the total limit is refused.
 *   node --test test/limits.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import archiver from 'archiver';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-limits-unit-'));
process.env.TEXOWL_MAX_PROJECT_BYTES = '300000';
process.env.TEXOWL_MAX_BINARY_BYTES = '100000';
process.env.TEXOWL_MAX_ARCHIVE_ENTRIES = '5';
const { FILE_LIMITS, validateFileBuffer, formatLimit } = await import('../src/security/filePolicy.js');
const { selectProjectFiles, readZipEntries } = await import('../src/services/projectImport.js');

const makeZip = (files) => new Promise((resolve, reject) => {
  const archive = archiver('zip', { zlib: { level: 9 } });
  const chunks = [];
  archive.on('data', (c) => chunks.push(c));
  archive.on('end', () => resolve(Buffer.concat(chunks)));
  archive.on('error', reject);
  for (const [name, content] of Object.entries(files)) archive.append(content, { name });
  archive.finalize();
});

const eps = (bytes) => Buffer.from(`%!PS-Adobe-3.0 EPSF-3.0\n${'%'.repeat(bytes)}`);
const doc = '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n';

test('the limits come from the environment', () => {
  assert.equal(FILE_LIMITS.maxProjectBytes, 300000);
  assert.equal(FILE_LIMITS.maxBinaryBytes, 100000);
  assert.equal(FILE_LIMITS.maxArchiveEntries, 5);
  assert.equal(formatLimit(100000), '97 KB');
});

test('without the variables, one binary file may be 1 GB and a project 4 GB', async () => {
  const saved = { ...process.env };
  delete process.env.TEXOWL_MAX_PROJECT_BYTES;
  delete process.env.TEXOWL_MAX_BINARY_BYTES;
  try {
    // A second copy of the module, which reads the environment as it is now.
    const defaults = await import('../src/security/filePolicy.js?defaults');
    // Below 2 GB: Node cannot read a bigger file into one buffer.
    assert.equal(defaults.FILE_LIMITS.maxBinaryBytes, 1024 * 1024 * 1024);
    assert.equal(defaults.FILE_LIMITS.maxProjectBytes, 4 * 1024 * 1024 * 1024);
    assert.equal(defaults.formatLimit(defaults.FILE_LIMITS.maxBinaryBytes), '1 GB');
    assert.equal(defaults.formatLimit(defaults.FILE_LIMITS.maxProjectBytes), '4 GB');
  } finally {
    process.env.TEXOWL_MAX_PROJECT_BYTES = saved.TEXOWL_MAX_PROJECT_BYTES;
    process.env.TEXOWL_MAX_BINARY_BYTES = saved.TEXOWL_MAX_BINARY_BYTES;
  }
});

test('a figure over the per-file limit is left out and says so', async () => {
  const zip = await makeZip({ 'main.tex': doc, 'figs/big.eps': eps(150000), 'figs/small.eps': eps(5000) });
  const { accepted, skipped } = await selectProjectFiles(readZipEntries(zip));
  assert.deepEqual(accepted.map((f) => f.path).sort(), ['figs/small.eps', 'main.tex']);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].path, 'figs/big.eps');
  assert.equal(skipped[0].kind, 'size');
  assert.equal(skipped[0].limit, 100000);
  assert.ok(skipped[0].bytes > 150000);
  assert.equal(skipped[0].reason, 'larger than 97 KB');
  assert.match(validateFileBuffer(eps(150000), '.eps'), /at most 97 KB/);
});

test('an archive that unpacks to more than the total limit is refused', async () => {
  const zip = await makeZip({
    'main.tex': doc,
    'a.eps': eps(90000), 'b.eps': eps(90000), 'c.eps': eps(90000), 'd.eps': eps(90000),
  });
  await assert.rejects(
    () => selectProjectFiles(readZipEntries(zip)),
    (error) => error.status === 413 && /larger than 292 KB/.test(error.message),
  );
});

test('an archive with too many entries is refused', async () => {
  const zip = await makeZip(Object.fromEntries(Array.from({ length: 6 }, (_v, i) => [`f${i}.tex`, 'x'])));
  assert.throws(() => readZipEntries(zip), (error) => error.status === 413);
});
