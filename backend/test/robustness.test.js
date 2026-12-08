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
