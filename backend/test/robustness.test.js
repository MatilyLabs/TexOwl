/**
 * Regression tests for the crash, data-loss and safety fixes of 1.0.3:
 * a folder path crashing the server, DNS rebinding and cross-site form
 * posts, saves in Git-repository folders, case-only renames, racing moves,
 * deleting the main document, export zip names, the Stop button and the
 * socket save replies.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3797;
const BASE = `http://localhost:${PORT}/api`;
const DATA = path.join(__dirname, '..', 'data-robustness-test');
const LOCAL = { 'Content-Type': 'application/json', 'X-TexOwl': '1' };

let server;

const call = async (url, { method = 'GET', body, headers = LOCAL } = {}) => {
  const resp = await fetch(`${BASE}${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: resp.status, body: json, text, headers: resp.headers };
};

/** A raw request with a chosen Host header (fetch does not allow setting it). */
const rawRequest = (urlPath, host) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, headers: { Host: host } }, (res) => {
    res.resume();
    res.on('end', () => resolve(res.statusCode));
  });
  req.on('error', reject);
  req.end();
});

const alive = async () => (await call('/health')).status === 200;

const newProject = async (name, template = 'article') => {
  const created = await call('/projects', { method: 'POST', body: { name, template } });
  assert.equal(created.status, 201, created.text);
  return created.body.data;
};

const projectDir = (id) => path.join(DATA, 'projects', id);

before(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  server = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, NODE_ENV: 'test', LATEX_TIMEOUT: '90000' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const deadline = Date.now() + 15000;
  for (;;) {
    try { if (await alive()) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('Server did not start within 15s');
    await new Promise((r) => setTimeout(r, 250));
  }
});

after(async () => {
  if (server) {
    server.kill();
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { windowsHide: true });
    await new Promise((r) => setTimeout(r, 500));
  }
  fs.rmSync(DATA, { recursive: true, force: true });
});

test('a folder requested as a file is refused and the server keeps running', async () => {
  const project = await newProject('Folder GET');
  assert.equal((await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'figs', isFolder: true } })).status, 200);
  assert.equal((await call(`/projects/${project.id}/files/figs`)).status, 400);
  assert.equal((await call(`/projects/${project.id}/files/figs?download=1`)).status, 400);
  assert.ok(await alive(), 'server still answers');
});

test('requests addressed to another host name are refused (DNS rebinding)', async () => {
  assert.equal(await rawRequest('/api/projects', `localhost:${PORT}`), 200);
  assert.equal(await rawRequest('/api/projects', `127.0.0.1:${PORT}`), 200);
  assert.equal(await rawRequest('/api/projects', `attacker.example:${PORT}`), 403);
  assert.equal(await rawRequest('/', `attacker.example:${PORT}`), 403);
});

test('a socket from a rebound host name is refused', async () => {
  const outcome = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Host: `attacker.example:${PORT}` } });
    ws.on('open', () => { ws.close(); resolve('open'); });
    ws.on('error', () => resolve('refused'));
  });
  assert.equal(outcome, 'refused');
});

test('changes without TexOwl\'s header (a cross-site form post) are refused', async () => {
  const before = (await call('/projects')).body.data.length;
  const form = await fetch(`${BASE}/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'name=Forged&template=article',
  });
  assert.equal(form.status, 403);
  assert.equal((await call('/projects')).body.data.length, before);
});

test('a project folder that is also a large Git repository still saves', async () => {
  const project = await newProject('Git folder');
  const objects = path.join(projectDir(project.id), '.git', 'objects');
  fs.mkdirSync(objects, { recursive: true });
  for (let i = 0; i < 2100; i += 1) fs.writeFileSync(path.join(objects, `o${i}`), 'x');
  const saved = await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT', body: { content: '\\documentclass{article}\\begin{document}Saved.\\end{document}\n' },
  });
  assert.equal(saved.status, 200, saved.text);
  const leftovers = fs.readdirSync(projectDir(project.id)).filter((name) => name.endsWith('.texowl-tmp'));
  assert.deepEqual(leftovers, [], 'the atomic save leaves no temporary file');
});

test('a case-only rename works', async () => {
  const project = await newProject('Case rename');
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'Chapter1.tex' } });
  const moved = await call(`/projects/${project.id}/files/Chapter1.tex/move`, { method: 'PATCH', body: { newPath: 'chapter1.tex' } });
  assert.equal(moved.status, 200, moved.text);
  assert.ok(fs.readdirSync(projectDir(project.id)).includes('chapter1.tex'));
  assert.ok(!fs.readdirSync(projectDir(project.id)).includes('Chapter1.tex'));
});

test('two moves to the same name never overwrite a file', async () => {
  const project = await newProject('Racing moves');
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'one.tex' } });
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'two.tex' } });
  await call(`/projects/${project.id}/files/one.tex`, { method: 'PUT', body: { content: 'ONE' } });
  await call(`/projects/${project.id}/files/two.tex`, { method: 'PUT', body: { content: 'TWO' } });
  const results = await Promise.all([
    call(`/projects/${project.id}/files/one.tex/move`, { method: 'PATCH', body: { newPath: 'dst.tex' } }),
    call(`/projects/${project.id}/files/two.tex/move`, { method: 'PATCH', body: { newPath: 'dst.tex' } }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const texts = fs.readdirSync(projectDir(project.id))
    .filter((name) => ['one.tex', 'two.tex', 'dst.tex'].includes(name))
    .map((name) => fs.readFileSync(path.join(projectDir(project.id), name), 'utf8'))
    .sort();
  assert.deepEqual(texts, ['ONE', 'TWO'], 'both texts still exist');
});

test('deleting the main document chooses another one', async () => {
  const project = await newProject('Main delete');
  const doc = '\\documentclass{article}\n\\begin{document}\nSecond.\n\\end{document}\n';
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'other/paper.tex' } });
  await call(`/projects/${project.id}/files/other/paper.tex`, { method: 'PUT', body: { content: doc } });
  const removed = await call(`/projects/${project.id}/files/main.tex`, { method: 'DELETE' });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(removed.body.mainFile, 'other/paper.tex');
  assert.equal((await call(`/projects/${project.id}`)).body.data.main_file, 'other/paper.tex');

  // The main document cannot be set to a folder or a missing file.
  assert.equal((await call(`/projects/${project.id}`, { method: 'PUT', body: { main_file: 'other' } })).status, 400);
  assert.equal((await call(`/projects/${project.id}`, { method: 'PUT', body: { main_file: 'gone.tex' } })).status, 400);
});

test('an exported zip has a safe folder name and no Git data', async () => {
  const project = await newProject('Thèse/draft: v2?');
  fs.mkdirSync(path.join(projectDir(project.id), '.git'), { recursive: true });
  fs.writeFileSync(path.join(projectDir(project.id), '.git', 'config'), '[core]');
  fs.writeFileSync(path.join(projectDir(project.id), 'main.aux'), 'build');
  const resp = await fetch(`${BASE}/projects/${project.id}/zip`);
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get('content-disposition'), /filename\*=UTF-8''Th%C3%A8se-draft-%20v2-\.zip/);
  const zip = Buffer.from(await resp.arrayBuffer()).toString('latin1');
  assert.ok(zip.includes('main.tex'));
  assert.ok(!zip.includes('.git/config'), 'no Git data');
  assert.ok(!zip.includes('main.aux'), 'no build files');
  assert.ok(!/Th.{1,2}se\/draft/.test(zip), 'no slash from the project name in the folder name');
});

/** name -> contents of every file in a zip (stored or deflated). */
const unzip = (zip) => {
  const files = new Map();
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  assert.ok(end >= 0, 'the download is a zip');
  let p = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n -= 1) {
    assert.equal(zip.readUInt32LE(p), 0x02014b50);
    const method = zip.readUInt16LE(p + 10);
    const compressedSize = zip.readUInt32LE(p + 20);
    const nameLength = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLength).toString('utf8');
    p += 46 + nameLength + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    if (name.endsWith('/')) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressedSize);
    files.set(name, method === 8 ? zlib.inflateRawSync(data) : data);
  }
  return files;
};

test('the zip download is streamed and holds the project files, with their own names', async () => {
  const project = await newProject('Résumé 2026');
  const dir = projectDir(project.id);
  const figure = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  fs.mkdirSync(path.join(dir, 'chapitres'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'chapitres', 'introducción.tex'), 'Introducción.\n');
  fs.mkdirSync(path.join(dir, '图'), { recursive: true });
  fs.writeFileSync(path.join(dir, '图', 'plot.png'), figure);
  fs.writeFileSync(path.join(dir, 'main.log'), 'build');
  fs.writeFileSync(path.join(dir, 'main.synctex.gz'), 'build');
  fs.mkdirSync(path.join(dir, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'x', 'index.tex'), 'no');

  const resp = await fetch(`${BASE}/projects/${project.id}/zip`);
  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get('content-type'), 'application/zip');
  assert.equal(resp.headers.get('content-disposition'),
    'attachment; filename="Resume 2026.zip"; filename*=UTF-8\'\'R%C3%A9sum%C3%A9%202026.zip');
  // Sent while it is built: no length known in advance.
  assert.equal(resp.headers.get('content-length'), null);
  assert.equal(resp.headers.get('transfer-encoding'), 'chunked');

  const files = unzip(Buffer.from(await resp.arrayBuffer()));
  const names = [...files.keys()];
  assert.ok(names.every((name) => name.startsWith('Résumé 2026/')), names.join(', '));
  assert.ok(files.has('Résumé 2026/main.tex'));
  assert.equal(files.get('Résumé 2026/chapitres/introducción.tex').toString('utf8'), 'Introducción.\n');
  assert.deepEqual(files.get('Résumé 2026/图/plot.png'), figure);
  assert.ok(!names.some((name) => /main\.log$|synctex|node_modules/.test(name)), 'no build files or node_modules');
  assert.equal(files.get('Résumé 2026/main.tex').toString('utf8'), fs.readFileSync(path.join(dir, 'main.tex'), 'utf8'));
});

test('the Stop button ends a compile that would loop forever', async () => {
  const project = await newProject('Endless');
  await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT', body: { content: '\\documentclass{article}\n\\begin{document}\n\\def\\a{\\a}\\a\n\\end{document}\n' },
  });
  const started = Date.now();
  const compiling = call('/compile', { method: 'POST', body: { projectId: project.id } });
  await new Promise((r) => setTimeout(r, 3000));
  const stop = await call(`/compile/${project.id}/stop`, { method: 'POST' });
  assert.equal(stop.status, 200);

  // Fixed and compiled again at once (Stop, edit, Compile): the clean-up of
  // the stopped compile must not kill the new one.
  await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT', body: { content: '\\documentclass{article}\n\\begin{document}\nFine.\n\\end{document}\n' },
  });
  const again = call('/compile', { method: 'POST', body: { projectId: project.id } });
  const result = await compiling;
  assert.equal(result.body.data.cancelled, true, result.text);
  assert.ok(Date.now() - started < 20000, 'stopped well before the timeout');
  const next = await again;
  assert.equal(next.body.data.success, true, next.text);
});

test('a compile after Stop works as before in a project with a bibliography', async () => {
  const project = await newProject('Stopped bibliography');
  const buildDir = path.join(DATA, 'builds', project.id);
  const good = (await call(`/projects/${project.id}/files/main.tex`)).body.data;
  assert.match(good, /\\bibliography\{/, 'the article template has a bibliography');
  const first = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(first.body.data.success, true, first.text);
  const firstPdf = fs.readFileSync(path.join(buildDir, 'main.pdf'));
  const firstAux = fs.readFileSync(path.join(buildDir, 'main.aux'), 'utf8');
  assert.ok(firstPdf.length > 0);

  await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT', body: { content: good.replace('\\end{document}', '\\def\\x{\\x}\\x\n\\end{document}') },
  });
  const compiling = call('/compile', { method: 'POST', body: { projectId: project.id } });
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await call(`/compile/${project.id}/stop`, { method: 'POST' })).status, 200);
  const stopped = await compiling;
  assert.equal(stopped.body.data.cancelled, true, stopped.text);

  // The killed engine left main.aux and main.pdf empty; the build folder is
  // put back as it was, so the preview keeps the last finished PDF.
  assert.ok(fs.readFileSync(path.join(buildDir, 'main.pdf')).equals(firstPdf), 'the last finished PDF is back');
  assert.equal(fs.readFileSync(path.join(buildDir, 'main.aux'), 'utf8'), firstAux);
  assert.deepEqual(fs.readdirSync(buildDir).filter((name) => name.startsWith('.texowl')), [], 'no copy is left behind');

  await call(`/projects/${project.id}/files/main.tex`, { method: 'PUT', body: { content: good.replace('Present', 'Show') } });
  const next = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(next.body.data.success, true, next.text);
  assert.deepEqual(next.body.data.parsedLog.filter((entry) => entry.type === 'error'), []);
  assert.ok(fs.statSync(path.join(buildDir, 'main.pdf')).size > 0);
  const served = await fetch(`${BASE}/projects/${project.id}/pdf?file=main.tex`, { headers: LOCAL });
  assert.equal(served.status, 200);
  assert.equal(Buffer.from(await served.arrayBuffer()).subarray(0, 5).toString('latin1'), '%PDF-');
});

test('a build folder left damaged by an earlier stopped compile repairs itself', async () => {
  const project = await newProject('Damaged build');
  const buildDir = path.join(DATA, 'builds', project.id);
  const first = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(first.body.data.success, true, first.text);

  // What a killed engine leaves behind: the files it had open are empty.
  for (const name of ['main.aux', 'main.out', 'main.pdf']) fs.writeFileSync(path.join(buildDir, name), '');
  const next = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(next.body.data.success, true, next.text);
  assert.ok(fs.statSync(path.join(buildDir, 'main.pdf')).size > 0);
  assert.ok(fs.statSync(path.join(buildDir, 'main.aux')).size > 0);
});

test('every draft compile typesets the text as it is now, also when BibTeX has nothing to do', async () => {
  // The article template has a bibliography and no citation: BibTeX reports
  // an error, after which the draft tool on Windows used to stop before
  // typesetting and the previous draft was shown as the new one.
  const project = await newProject('Draft twice');
  const file = path.join(projectDir(project.id), 'main.tex');
  for (const marker of ['DRAFT-ONE', 'DRAFT-TWO', 'DRAFT-THREE']) {
    if (marker === 'DRAFT-THREE') {
      const full = await call('/compile', { method: 'POST', body: { projectId: project.id } });
      assert.equal(full.body.data.success, true, full.text);
    }
    const source = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, source.replace('\\end{document}', `\\typeout{${marker}}\n\\end{document}`));
    const draft = await call('/compile', { method: 'POST', body: { projectId: project.id, draft: true } });
    assert.equal(draft.body.data.success, true, draft.text);
    assert.ok(draft.body.data.log.includes(marker), `the draft log is from this run (${marker})`);
  }
});

test('history never reads or writes through a link to a folder outside the project', async () => {
  const project = await newProject('Linked folder');
  const outside = path.join(DATA, 'outside-folder');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'data.txt'), 'OUTSIDE-1\n');
  const link = path.join(projectDir(project.id), 'link');

  // An older version recorded a real folder named "link"...
  fs.mkdirSync(link);
  fs.writeFileSync(path.join(link, 'data.txt'), 'INSIDE\n');
  const first = await call(`/projects/${project.id}/history/checkpoints`, { method: 'POST', body: { label: 'real folder' } });
  assert.equal(first.status, 201, first.text);

  // ...which is now a link (junction on Windows) to a folder elsewhere.
  fs.rmSync(link, { recursive: true });
  fs.symlinkSync(outside, link, 'junction');
  const second = await call(`/projects/${project.id}/history/checkpoints`, { method: 'POST', body: { label: 'with link' } });
  assert.equal(second.status, 201, second.text);
  const list = await call(`/projects/${project.id}/history`);
  const withLink = list.body.data.find((revision) => revision.label === 'with link');
  assert.ok(!JSON.stringify(withLink.changedFiles).includes('"A","path":"link/'), 'no file was recorded through the link');

  fs.writeFileSync(path.join(outside, 'data.txt'), 'OUTSIDE-2\n');
  const whole = await call(`/projects/${project.id}/history/${first.body.data.id}/restore`, { method: 'POST', body: {} });
  assert.equal(whole.status, 400, whole.text);
  const single = await call(`/projects/${project.id}/history/${first.body.data.id}/restore`, { method: 'POST', body: { path: 'link/data.txt' } });
  assert.equal(single.status, 400, single.text);
  assert.equal(fs.readFileSync(path.join(outside, 'data.txt'), 'utf8'), 'OUTSIDE-2\n', 'the outside file was not touched');
  fs.rmSync(link, { recursive: true, force: true });
});

test('a deleted \\input file or .bib is reported, not hidden by the last build', async () => {
  const project = await newProject('Deleted input');
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'chapters', type: 'folder' } });
  await call(`/projects/${project.id}/files/chapters/two.tex`, { method: 'PUT', body: { content: 'Two.\n' } });
  await call(`/projects/${project.id}/files/refs.bib`, { method: 'PUT', body: { content: '@misc{k1, title={T}, author={A}, year={2020}}\n' } });
  await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT',
    body: { content: '\\documentclass{article}\n\\begin{document}\n\\input{chapters/two}\n\\cite{k1}\n\\bibliographystyle{plain}\n\\bibliography{refs}\n\\end{document}\n' },
  });
  const good = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(good.body.data.success, true, good.text);

  await call(`/projects/${project.id}/files/refs.bib`, { method: 'DELETE' });
  const noBib = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(noBib.body.data.success, false, 'a deleted .bib fails the compile');
  assert.ok(noBib.body.data.parsedLog.some((entry) => /refs\.bib/.test(entry.message)), noBib.text);

  await call(`/projects/${project.id}/files/chapters/two.tex`, { method: 'DELETE' });
  const noInput = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(noInput.body.data.success, false);
  assert.ok(noInput.body.data.parsedLog.some((entry) => /chapters\/two\.tex' not found/.test(entry.message)), noInput.text);
});

test('compiling a project with no main document picks one, or says what is missing', async () => {
  const project = await newProject('No main');
  const deleted = await call(`/projects/${project.id}/files/main.tex`, { method: 'DELETE' });
  assert.ok([200, 204].includes(deleted.status), deleted.text);
  assert.equal((await call(`/projects/${project.id}`)).body.data.main_file, null);

  const nothing = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(nothing.status, 400);
  assert.match(nothing.body.message, /no main document/i);

  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'paper.tex' } });
  await call(`/projects/${project.id}/files/paper.tex`, {
    method: 'PUT', body: { content: '\\documentclass{article}\n\\begin{document}\nPaper.\n\\end{document}\n' },
  });
  const compiled = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(compiled.body.data.success, true, compiled.text);
  assert.equal(compiled.body.data.file, 'paper.tex');
  assert.equal((await call(`/projects/${project.id}`)).body.data.main_file, 'paper.tex');
});

test('a Git lock left by a killed checkpoint does not block compiling or file changes', async () => {
  const project = await newProject('Stale lock');
  const lock = path.join(DATA, 'repositories', `${project.id}.git`, 'index.lock');
  fs.writeFileSync(lock, '');
  const old = new Date(Date.now() - 5 * 60 * 1000);
  fs.utimesSync(lock, old, old);
  const created = await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'notes.tex' } });
  assert.equal(created.status, 200, created.text);
  assert.equal(fs.existsSync(lock), false, 'the stale lock was cleared');

  // A fresh lock (a git process may still be running) is left alone, and
  // compiling goes ahead anyway.
  fs.writeFileSync(lock, '');
  const compiled = await call('/compile', { method: 'POST', body: { projectId: project.id } });
  assert.equal(compiled.status, 200, compiled.text);
  assert.equal(compiled.body.data.success, true, compiled.text);
  fs.rmSync(lock, { force: true });
});

test('socket save replies name the save they answer', async () => {
  const project = await newProject('Socket replies');
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  const ask = (message) => new Promise((resolve) => {
    ws.once('message', (data) => resolve(JSON.parse(data)));
    ws.send(JSON.stringify(message));
  });
  const saved = await ask({ type: 'save', projectId: project.id, path: 'main.tex', seq: 7, content: '% saved\n' });
  assert.equal(saved.type, 'saved');
  assert.equal(saved.seq, 7);
  const failed = await ask({ type: 'save', projectId: project.id, path: 'figure.png', seq: 8, content: 'x' });
  assert.equal(failed.type, 'error');
  assert.equal(failed.seq, 8);
  assert.equal(failed.path, 'figure.png');
  ws.close();
});

test('an error in a draft or chapter-only compile names the main document and its line', async () => {
  const project = await newProject('Draft error');
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'chapters', type: 'folder' } });
  await call(`/projects/${project.id}/files/chapters/one.tex`, { method: 'PUT', body: { content: '\\chapter{One}\nText.\n' } });
  await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT',
    body: { content: '\\documentclass{report}\n\\begin{document}\n\\include{chapters/one}\n\\undefinedmacro\n\\end{document}\n' },
  });
  const scopes = await call(`/compile/${project.id}/scopes?file=main.tex`);
  const scope = scopes.body.data.scopes[0];
  assert.ok(scope, scopes.text);

  for (const options of [{}, { draft: true }, { scope: scope.id }, { scope: scope.id, draft: true }]) {
    const result = await call('/compile', { method: 'POST', body: { projectId: project.id, ...options } });
    const log = result.body.data.parsedLog;
    const error = log.find((entry) => entry.type === 'error' && /Undefined control sequence/.test(entry.message));
    assert.ok(error, `${JSON.stringify(options)}: ${result.text.slice(0, 400)}`);
    assert.equal(error.file, 'main.tex', JSON.stringify(options));
    assert.equal(error.line, 4, JSON.stringify(options));
    assert.ok(!log.some((entry) => /__texowl_/.test(entry.file || '')), JSON.stringify(options));
  }
});

test('an unknown API address answers "not found" in JSON, not the app page', async () => {
  for (const url of ['/projects/a/b', '/no-such-thing', '/projects/a/b/history/state']) {
    const missing = await call(url);
    assert.equal(missing.status, 404, url);
    assert.equal(missing.body?.error, true, `${url}: ${missing.text.slice(0, 80)}`);
  }
});

test('a folder cannot be moved into itself, however the names are capitalised', async () => {
  const project = await newProject('Folder into itself');
  await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'Chapters', type: 'folder' } });
  await call(`/projects/${project.id}/files/Chapters/one.tex`, { method: 'PUT', body: { content: 'One.\n' } });
  const move = (newPath) => call(`/projects/${project.id}/files/Chapters/move`, { method: 'PATCH', body: { newPath } });

  assert.equal((await move('Chapters/old')).status, 400);
  const otherCase = await move('chapters/old');
  assert.notEqual(otherCase.status, 500, otherCase.text);
  if (process.platform !== 'linux') {
    // "chapters" is the same folder as "Chapters" here.
    assert.equal(otherCase.status, 400, otherCase.text);
    assert.match(otherCase.body.message, /inside itself/);
    assert.ok(fs.existsSync(path.join(projectDir(project.id), 'Chapters', 'one.tex')));
    // A rename that only changes the capitals is still fine.
    assert.equal((await move('chapters')).status, 200);
    assert.ok(fs.readdirSync(projectDir(project.id)).includes('chapters'));
  }
});

test('opening the PDF of a project that was never compiled says so in words', async () => {
  const project = await newProject('No PDF yet');
  const page = await call(`/projects/${project.id}/pdf?download=1`, {
    headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  });
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.text, /No PDF yet/);
  assert.equal(page.body, null, 'not JSON');

  const data = await call(`/projects/${project.id}/pdf`);
  assert.equal(data.status, 404);
  assert.equal(data.body.error, true);
  assert.equal((await call(`/projects/${project.id}/pdf?optional=1`)).status, 204);
});

test('"Keep my version" replaces the file the user was asked about, never a newer change', async () => {
  const project = await newProject('Keep my version');
  const url = `/projects/${project.id}/files/main.tex`;
  const onDisk = path.join(projectDir(project.id), 'main.tex');
  const save = (body) => call(url, { method: 'PUT', body: { clientId: 'window-1', ...body } });
  const base = (await call(url)).body.version;

  // Another program changes the file: the save is refused and says which
  // version of the file the user is asked about.
  fs.writeFileSync(onDisk, 'theirs 1');
  const refused = await save({ content: 'mine', baseVersion: base });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.conflict, 'changed');
  assert.equal(typeof refused.body.version, 'string');

  // It changes again before the answer arrives: the answer was about
  // "theirs 1", so "theirs 2" is not replaced.
  fs.writeFileSync(onDisk, 'theirs 2');
  const again = await save({ content: 'mine', baseVersion: base, force: true, overVersion: refused.body.version });
  assert.equal(again.status, 409, again.text);
  assert.notEqual(again.body.version, refused.body.version);
  assert.equal(fs.readFileSync(onDisk, 'utf8'), 'theirs 2');

  const kept = await save({ content: 'mine', baseVersion: base, force: true, overVersion: again.body.version });
  assert.equal(kept.status, 200, kept.text);
  assert.equal(fs.readFileSync(onDisk, 'utf8'), 'mine');

  // The same for a file that was deleted and came back with other text.
  fs.rmSync(onDisk);
  const gone = await save({ content: 'mine 2', baseVersion: kept.body.version });
  assert.equal(gone.status, 409, gone.text);
  assert.equal(gone.body.conflict, 'deleted');
  assert.equal(gone.body.version, null);
  fs.writeFileSync(onDisk, 'theirs 3');
  const back = await save({ content: 'mine 2', force: true, overVersion: null });
  assert.equal(back.status, 409, back.text);
  assert.equal(back.body.conflict, 'changed');
  assert.equal(fs.readFileSync(onDisk, 'utf8'), 'theirs 3');
  fs.rmSync(onDisk);
  assert.equal((await save({ content: 'mine 2', force: true, overVersion: null })).status, 200);
  assert.equal(fs.readFileSync(onDisk, 'utf8'), 'mine 2');

  // A forced save that names no version goes ahead, as before.
  fs.writeFileSync(onDisk, 'theirs 4');
  assert.equal((await save({ content: 'mine 3', force: true })).status, 200);
  assert.equal(fs.readFileSync(onDisk, 'utf8'), 'mine 3');
});

// ---------------------------------------------------------------------------
// QA round 7
// ---------------------------------------------------------------------------

const gitIn = (cwd, ...args) => new Promise((resolve, reject) => {
  const child = spawn('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, windowsHide: true, stdio: 'ignore' });
  child.on('error', reject);
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args.join(' ')} exited with ${code}`))));
});

test('a sub-folder that is a Git repository of its own is kept in History, file by file', async () => {
  const project = await newProject('Nested repository');
  const dir = projectDir(project.id);
  const version = async (label) => {
    const made = await call(`/projects/${project.id}/history/checkpoints`, { method: 'POST', body: { label } });
    assert.equal(made.status, 201, made.text);
    return made.body.data;
  };
  const historic = (revision, file) => call(`/projects/${project.id}/history/${revision}/file?path=${encodeURIComponent(file)}`);

  // A cloned folder with commits, and one that was only "git init"-ed.
  fs.mkdirSync(path.join(dir, 'figures', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'figures', 'plot.tex'), 'plot one\n');
  fs.writeFileSync(path.join(dir, 'figures', 'sub', 'deep.tex'), 'deep\n');
  await gitIn(path.join(dir, 'figures'), 'init', '-q');
  await gitIn(path.join(dir, 'figures'), 'add', '-A');
  await gitIn(path.join(dir, 'figures'), 'commit', '-q', '-m', 'theirs');
  fs.mkdirSync(path.join(dir, 'drafts'));
  fs.writeFileSync(path.join(dir, 'drafts', 'note.tex'), 'note\n');
  await gitIn(path.join(dir, 'drafts'), 'init', '-q');

  const first = await version('With repositories');
  assert.ok(first.changedFiles.some((file) => file.path === 'figures/plot.tex'), JSON.stringify(first.changedFiles));
  assert.ok(first.changedFiles.some((file) => file.path === 'drafts/note.tex'), JSON.stringify(first.changedFiles));
  assert.ok(!first.changedFiles.some((file) => file.path === 'figures'), 'no placeholder for the folder');
  assert.equal((await historic(first.id, 'figures/plot.tex')).body.data.content, 'plot one\n');

  // An edit and a delete inside the folder are both recorded.
  fs.writeFileSync(path.join(dir, 'figures', 'plot.tex'), 'plot two\n');
  fs.rmSync(path.join(dir, 'figures', 'sub', 'deep.tex'));
  const second = await version('Edited');
  const changes = Object.fromEntries(second.changedFiles.map((file) => [file.path, file.status]));
  assert.equal(changes['figures/plot.tex'], 'M', JSON.stringify(second.changedFiles));
  assert.equal(changes['figures/sub/deep.tex'], 'D', JSON.stringify(second.changedFiles));

  // The folder is deleted in TexOwl; a restore brings its files back.
  const removed = await call(`/projects/${project.id}/files/figures`, { method: 'DELETE' });
  assert.equal(removed.status, 204, removed.text);
  assert.ok(!fs.existsSync(path.join(dir, 'figures')));
  const restored = await call(`/projects/${project.id}/history/${first.id}/restore`, { method: 'POST', body: {} });
  assert.equal(restored.status, 200, restored.text);
  assert.equal(fs.readFileSync(path.join(dir, 'figures', 'plot.tex'), 'utf8'), 'plot one\n');
  assert.equal(fs.readFileSync(path.join(dir, 'figures', 'sub', 'deep.tex'), 'utf8'), 'deep\n');
});

test('History shows file names with accents and other scripts as they are', async () => {
  const project = await newProject('Names in history');
  const dir = projectDir(project.id);
  const names = ['\u00dcbersicht.tex', 'kapitel/einf\u00fchrung.tex', '\u65e5\u672c\u8a9e/\u7ae0.tex'];
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), 'one\n');
  }
  const made = await call(`/projects/${project.id}/history/checkpoints`, { method: 'POST', body: { label: 'Names' } });
  assert.equal(made.status, 201, made.text);
  const listed = made.body.data.changedFiles.map((file) => file.path);
  for (const name of names) {
    assert.ok(listed.includes(name), `${name} in ${JSON.stringify(listed)}`);
    const file = await call(`/projects/${project.id}/history/${made.body.data.id}/file?path=${encodeURIComponent(name)}`);
    assert.equal(file.status, 200, file.text);
    fs.writeFileSync(path.join(dir, name), 'two\n');
    const back = await call(`/projects/${project.id}/history/${made.body.data.id}/restore`, { method: 'POST', body: { path: name } });
    assert.equal(back.status, 200, back.text);
    assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'one\n');
  }
});

test('names Windows reserves for devices are refused, however they are written', async () => {
  const project = await newProject('Reserved names');
  for (const name of ['CONIN$.tex', 'conout$.tex', 'con .tex', 'NUL  .tex', 'COM\u00b9.tex', 'aux.tex', 'notes/PRN.tex']) {
    const made = await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: name } });
    assert.equal(made.status, 400, `${name}: ${made.text}`);
  }
  for (const name of ['console.tex', 'auxiliary.tex', 'com10.tex', 'conin.tex']) {
    const made = await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: name } });
    assert.ok(made.status < 300, `${name}: ${made.text}`);
  }
});

test('a file Git cannot record does not stop History for the other files', { skip: process.platform !== 'win32' }, async () => {
  const project = await newProject('Unreadable file');
  const dir = projectDir(project.id);
  // Made by another program (TexOwl refuses the name): Git cannot open it.
  fs.writeFileSync(`\\\\?\\${path.join(dir, 'CONIN$.tex')}`, 'device name\n');
  fs.writeFileSync(path.join(dir, 'chapter.tex'), 'chapter\n');
  const made = await call(`/projects/${project.id}/history/checkpoints`, { method: 'POST', body: { label: 'Still works' } });
  assert.equal(made.status, 201, made.text);
  assert.ok(made.body.data.changedFiles.some((file) => file.path === 'chapter.tex'), JSON.stringify(made.body.data.changedFiles));
  assert.equal((await call(`/projects/${project.id}/history`)).status, 200);
  // Deleting still works, the odd file included.
  assert.equal((await call(`/projects/${project.id}/files/chapter.tex`, { method: 'DELETE' })).status, 204);
  assert.equal((await call(`/projects/${project.id}/files/${encodeURIComponent('CONIN$.tex')}`, { method: 'DELETE' })).status, 204);
});

test('a file with a non-Latin name can be downloaded', async () => {
  const project = await newProject('Download names');
  const dir = projectDir(project.id);
  for (const name of ['\u65e5\u672c\u8a9e.tex', '\u0395\u03bb\u03bb\u03b7\u03bd\u03b9\u03ba\u03ac.tex', 'emoji\ud83d\ude00.tex', '\u00fcber uns.tex']) {
    fs.writeFileSync(path.join(dir, name), 'text\n');
    const got = await call(`/projects/${project.id}/files/${encodeURIComponent(name)}?download=1`);
    assert.equal(got.status, 200, `${name}: ${got.text}`);
    assert.equal(got.text, 'text\n');
    const header = got.headers.get('content-disposition');
    assert.ok(header.includes(`filename*=UTF-8''${encodeURIComponent(name)}`), header);
    assert.match(header, /filename="[ -~]+\.tex"/);
  }
});

test('deleting a project while it compiles removes it completely, or not at all', async () => {
  const project = await newProject('Deleted while compiling');
  await call(`/projects/${project.id}/files/main.tex`, {
    method: 'PUT', body: { content: '\\documentclass{article}\n\\begin{document}\n\\def\\a{\\a}\\a\n\\end{document}\n' },
  });
  const compiling = call('/compile', { method: 'POST', body: { projectId: project.id } });
  await new Promise((r) => setTimeout(r, 1500));
  const removed = await call(`/projects/${project.id}`, { method: 'DELETE' });
  await compiling;
  const listed = (await call('/projects')).body.data.some((item) => item.id === project.id);
  if (removed.status === 204) {
    assert.equal(listed, false);
    assert.ok(!fs.existsSync(projectDir(project.id)), 'the project folder is gone');
    assert.ok(!fs.existsSync(path.join(DATA, 'builds', project.id)), 'the build folder is gone');
  } else {
    assert.equal(removed.status, 409, removed.text);
    assert.equal(listed, true, 'still in the list, so it can be deleted again');
    assert.ok(fs.existsSync(projectDir(project.id)));
    assert.equal((await call(`/projects/${project.id}`, { method: 'DELETE' })).status, 204);
  }
  assert.equal(removed.status, 204, 'the compile is stopped, so the delete goes through');
});

test('a project whose folder is gone says so, and a save does not make a new folder', async () => {
  const project = await newProject('Folder moved away');
  const dir = projectDir(project.id);
  fs.renameSync(dir, `${dir}-moved`);

  const opened = await call(`/projects/${project.id}`);
  assert.equal(opened.status, 410, opened.text);
  assert.match(opened.body.message, /cannot be found/);
  const saved = await call(`/projects/${project.id}/files/main.tex`, { method: 'PUT', body: { content: 'typed' } });
  assert.equal(saved.status, 410, saved.text);
  assert.equal((await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'new.tex' } })).status, 410);
  assert.ok(!fs.existsSync(dir), 'no folder was made');

  const reply = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/ws`, { origin: `http://localhost:${PORT}` });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'save', projectId: project.id, path: 'main.tex', seq: 1, content: 'typed' })));
    ws.on('message', (data) => { resolve(JSON.parse(data.toString())); ws.close(); });
    ws.on('error', reject);
  });
  assert.equal(reply.type, 'error', JSON.stringify(reply));
  assert.ok(!fs.existsSync(dir), 'no folder was made by the socket save');

  // The folder comes back: the project works again.
  fs.renameSync(`${dir}-moved`, dir);
  assert.equal((await call(`/projects/${project.id}`)).status, 200);
  // And a project without its folder can still be removed from the list.
  fs.renameSync(dir, `${dir}-moved`);
  assert.equal((await call(`/projects/${project.id}`, { method: 'DELETE' })).status, 204);
  fs.rmSync(`${dir}-moved`, { recursive: true, force: true });
});

test('small input checks: Git data, copies, wrong types and broken JSON', async () => {
  const project = await newProject('Input checks');
  const dir = projectDir(project.id);

  // The user's own Git data is not deleted through TexOwl.
  fs.mkdirSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const git = await call(`/projects/${project.id}/files/.git`, { method: 'DELETE' });
  assert.equal(git.status, 400, git.text);
  assert.ok(fs.existsSync(path.join(dir, '.git', 'HEAD')));

  // A copy keeps the description and a name within the limit.
  const longName = 'N'.repeat(200);
  assert.equal((await call(`/projects/${project.id}`, { method: 'PUT', body: { name: longName, description: 'About it' } })).status, 200);
  const copy = await call(`/projects/${project.id}/duplicate`, { method: 'POST' });
  assert.ok(copy.status < 300, copy.text);
  const copied = (await call(`/projects/${copy.body.data.id}`)).body.data;
  assert.equal(copied.description, 'About it');
  assert.ok(copied.name.length <= 200 && copied.name.endsWith('(Copy)'), copied.name);
  assert.equal((await call(`/projects/${copied.id}`, { method: 'PUT', body: { name: copied.name } })).status, 200);

  // Values of the wrong type are refused, not crashed on.
  assert.equal((await call(`/projects/${project.id}`, { method: 'PUT', body: { description: { a: 1 } } })).status, 400);
  assert.equal((await call('/compile', { method: 'POST', body: { projectId: { a: 1 } } })).status, 400);

  // A broken request body gets a plain message.
  const broken = await fetch(`${BASE}/projects/${project.id}`, { method: 'PUT', headers: LOCAL, body: '{"name": ' });
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).message, 'The request is not valid JSON.');

  // The main document follows a rename when only the capitals of the request differ.
  if (process.platform !== 'linux') {
    const moved = await call(`/projects/${project.id}/files/MAIN.TEX/move`, { method: 'PATCH', body: { newPath: 'paper.tex' } });
    assert.equal(moved.status, 200, moved.text);
    assert.equal((await call(`/projects/${project.id}`)).body.data.main_file, 'paper.tex');
  }
  assert.ok(await alive());
});

const socketSave = (message) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  ws.on('open', () => ws.send(JSON.stringify({ type: 'save', seq: 1, ...message })));
  ws.on('message', (data) => { resolve(JSON.parse(data.toString())); ws.close(); });
  ws.on('error', reject);
});

test('a text file that is not UTF-8 is not opened for editing and never written over', async () => {
  const project = await newProject('Latin-1 file');
  const onDisk = path.join(projectDir(project.id), 'latin.tex');
  const bytes = Buffer.from('R\u00e9sum\u00e9 \u00fcber na\u00efve\n', 'latin1');
  fs.writeFileSync(onDisk, bytes);
  const url = `/projects/${project.id}/files/latin.tex`;

  const opened = await call(url);
  assert.equal(opened.status, 415, opened.text);
  assert.equal(opened.body.code, 'NOT_UTF8');
  assert.match(opened.body.message, /not saved as UTF-8/);

  assert.equal((await call(url, { method: 'PUT', body: { content: 'typed' } })).status, 415);
  const reply = await socketSave({ projectId: project.id, path: 'latin.tex', content: 'typed' });
  assert.equal(reply.type, 'error', JSON.stringify(reply));
  assert.ok(fs.readFileSync(onDisk).equals(bytes), 'the bytes are untouched');

  // It can still be downloaded as it is.
  const raw = await fetch(`${BASE}${url}?download=1`, { headers: LOCAL });
  assert.equal(raw.status, 200);
  assert.ok(Buffer.from(await raw.arrayBuffer()).equals(bytes));
});

test('a file with Windows line ends keeps them when it is saved', async () => {
  const project = await newProject('Line ends');
  const dir = projectDir(project.id);
  const url = (name) => `/projects/${project.id}/files/${name}`;

  fs.writeFileSync(path.join(dir, 'windows.tex'), 'one\r\ntwo\r\n');
  const opened = await call(url('windows.tex'));
  assert.equal(opened.body.data, 'one\r\ntwo\r\n');
  // The editor sends "\n" line ends.
  const saved = await call(url('windows.tex'), {
    method: 'PUT', body: { content: 'one\ntwo\nthree\n', baseVersion: opened.body.version, clientId: 'w1' },
  });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(fs.readFileSync(path.join(dir, 'windows.tex'), 'utf8'), 'one\r\ntwo\r\nthree\r\n');
  assert.equal(saved.body.version, (await call(url('windows.tex'))).body.version, 'the version is that of the file as written');

  const reply = await socketSave({
    projectId: project.id, path: 'windows.tex', content: 'one\ntwo\nthree\nfour\n', baseVersion: saved.body.version, clientId: 'w1',
  });
  assert.equal(reply.type, 'saved', JSON.stringify(reply));
  assert.equal(fs.readFileSync(path.join(dir, 'windows.tex'), 'utf8'), 'one\r\ntwo\r\nthree\r\nfour\r\n');

  // The same text sent again is not a conflict, and a Unix file stays as it is.
  const same = await call(url('windows.tex'), { method: 'PUT', body: { content: 'one\ntwo\nthree\nfour\n', baseVersion: 'stale', clientId: 'w2' } });
  assert.equal(same.status, 200, same.text);
  fs.writeFileSync(path.join(dir, 'unix.tex'), 'a\nb\n');
  assert.equal((await call(url('unix.tex'), { method: 'PUT', body: { content: 'a\nb\nc\n' } })).status, 200);
  assert.equal(fs.readFileSync(path.join(dir, 'unix.tex'), 'utf8'), 'a\nb\nc\n');
});
