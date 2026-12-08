/**
 * What a request may name, on the real server: never Git data, however the
 * path is spelled; files that are in the folder under names TexOwl would not
 * make itself; a file standing where a folder is needed; text that is not
 * text; and names that change only their capitals.
 *
 * Run:  node --test test/paths.test.js
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3787;
const BASE = `http://localhost:${PORT}/api`;
const DATA = path.join(__dirname, '..', 'data-paths-test');
const LOCAL = { 'Content-Type': 'application/json', 'X-TexOwl': '1' };

let server;

const call = async (url, { method = 'GET', body } = {}) => {
  const resp = await fetch(`${BASE}${url}`, { method, headers: LOCAL, body: body ? JSON.stringify(body) : undefined });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: resp.status, body: json, text };
};

const newProject = async (name) => {
  const created = await call('/projects', { method: 'POST', body: { name, template: 'article' } });
  assert.equal(created.status, 201, created.text);
  return created.body.data;
};

const projectDir = (id) => path.join(DATA, 'projects', id);
const fileUrl = (id, name) => `/projects/${id}/files/${name.split('/').map(encodeURIComponent).join('/')}`;

before(async () => {
  fs.rmSync(DATA, { recursive: true, force: true });
  server = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const deadline = Date.now() + 15000;
  for (;;) {
    try { if ((await call('/health')).status === 200) break; } catch { /* not up yet */ }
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

test('Git data cannot be read, deleted or moved, however the path is spelled', async () => {
  const project = await newProject('Git data');
  const dir = projectDir(project.id);
  for (const folder of ['.git', path.join('nested', '.git')]) {
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, folder, 'HEAD'), 'ref: refs/heads/main\n');
  }
  fs.writeFileSync(path.join(dir, 'nested', 'a.tex'), 'A\n');
  const intact = () => fs.existsSync(path.join(dir, '.git', 'HEAD'))
    && fs.existsSync(path.join(dir, 'nested', '.git', 'HEAD'))
    && fs.existsSync(path.join(dir, 'main.tex'));

  // Already percent-encoded, as a crafted request would send them.
  const spellings = [
    '.git', '.GIT', '.git/HEAD', 'nested/.git', 'nested/.Git/HEAD',
    'x%5C..%5C.git', 'nested%5C.git', 'nested/x%5C..%5C.git', 'nested%5C.git%5CHEAD',
    '.git%3A%3A%24INDEX_ALLOCATION', 'nested/.git%3A%3A%24INDEX_ALLOCATION',
    '.git.', '.git%20', 'nested/.git..',
    'main.tex%3A%3A%24DATA',
  ];
  for (const spelling of spellings) {
    const removed = await call(`/projects/${project.id}/files/${spelling}`, { method: 'DELETE' });
    assert.equal(removed.status, 400, `DELETE ${spelling}: ${removed.text}`);
    assert.ok(intact(), `DELETE ${spelling} left everything in place`);
    const moved = await call(`/projects/${project.id}/files/${spelling}/move`, { method: 'PATCH', body: { newPath: 'moved' } });
    assert.equal(moved.status, 400, `MOVE ${spelling}: ${moved.text}`);
    assert.ok(intact() && !fs.existsSync(path.join(dir, 'moved')), `MOVE ${spelling} moved nothing`);
  }
  const read = await call(`/projects/${project.id}/files/.git/HEAD`);
  assert.equal(read.status, 400, read.text);

  // The short name Windows may give the folder ("GIT~1") is the folder too.
  for (const short of ['GIT~1', 'nested/GIT~1']) {
    const removed = await call(`/projects/${project.id}/files/${short}`, { method: 'DELETE' });
    assert.ok([400, 404].includes(removed.status), `DELETE ${short}: ${removed.status}`);
    assert.ok(intact(), `DELETE ${short} left everything in place`);
  }

  // A folder that holds a repository is still the user's to delete as a whole.
  const whole = await call(`/projects/${project.id}/files/nested`, { method: 'DELETE' });
  assert.equal(whole.status, 204, whole.text);
});

test('a file that is in the folder is saved under the name it has', async () => {
  const project = await newProject('Odd names');
  const dir = projectDir(project.id);
  const decomposed = 'café.tex'; // "é" as two characters, as macOS writes it
  for (const name of ['-dash.tex', '.hidden.tex', decomposed]) {
    fs.writeFileSync(path.join(dir, name), 'before\n');
    const read = await call(fileUrl(project.id, name));
    assert.equal(read.status, 200, `${name}: ${read.text}`);
    const saved = await call(fileUrl(project.id, name), {
      method: 'PUT', body: { content: 'after\n', baseVersion: read.body.version },
    });
    assert.equal(saved.status, 200, `${name}: ${saved.text}`);
    assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'after\n', name);
  }
  // No second file under the composed spelling of the name.
  assert.equal(fs.readdirSync(dir).filter((name) => name.normalize('NFC') === 'café.tex').length, 1);

  // History shows such a file as well.
  const versions = await call(`/projects/${project.id}/history`);
  assert.equal(versions.status, 200, versions.text);
  const latest = versions.body.data[0].id;
  const shown = await call(`/projects/${project.id}/history/${latest}/file?path=${encodeURIComponent('-dash.tex')}`);
  assert.equal(shown.status, 200, shown.text);
  assert.equal(shown.body.data.content, 'after\n');

  // A new file still needs a name TexOwl makes.
  const fresh = await call(fileUrl(project.id, '-new.tex'), { method: 'PUT', body: { content: 'x\n' } });
  assert.equal(fresh.status, 400, fresh.text);
  assert.ok(!fs.existsSync(path.join(dir, '-new.tex')));
});

test('a file standing where a folder is needed is said plainly', async () => {
  const project = await newProject('In the way');
  const dir = projectDir(project.id);
  const created = await call(`/projects/${project.id}/files`, { method: 'POST', body: { path: 'main.tex/new.tex' } });
  assert.equal(created.status, 409, created.text);
  const saved = await call(fileUrl(project.id, 'main.tex/new.tex'), { method: 'PUT', body: { content: 'x\n' } });
  assert.equal(saved.status, 400, saved.text);
  assert.match(saved.body.message, /name of a folder/);
  const moved = await call(`${fileUrl(project.id, 'references.bib')}/move`, { method: 'PATCH', body: { newPath: 'main.tex/refs.bib' } });
  assert.equal(moved.status, 409, moved.text);
  assert.ok(fs.statSync(path.join(dir, 'main.tex')).isFile() && fs.existsSync(path.join(dir, 'references.bib')));

  fs.mkdirSync(path.join(dir, 'f.tex'));
  const overFolder = await call(fileUrl(project.id, 'f.tex'), { method: 'PUT', body: { content: 'x\n', baseVersion: 'abc' } });
  assert.equal(overFolder.status, 400, overFolder.text);
  assert.match(overFolder.body.message, /folder has this name/);
});

test('a file with null bytes is not opened as text, and such text is not "too large"', async () => {
  const project = await newProject('Not text');
  const dir = projectDir(project.id);
  const bytes = Buffer.from([0x61, 0x00, 0x62, 0x0a]);
  fs.writeFileSync(path.join(dir, 'zero.tex'), bytes);
  const read = await call(fileUrl(project.id, 'zero.tex'));
  assert.equal(read.status, 415, read.text);
  assert.equal(read.body.code, 'NOT_TEXT');
  const saved = await call(fileUrl(project.id, 'zero.tex'), { method: 'PUT', body: { content: 'ab\n' } });
  assert.equal(saved.status, 415, saved.text);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'zero.tex')), bytes);

  const withNull = await call(fileUrl(project.id, 'main.tex'), { method: 'PUT', body: { content: 'a\u0000b\n' } });
  assert.equal(withNull.status, 415, withNull.text);
});

test('a rename that only changes capitals is recorded in History', async () => {
  const project = await newProject('Capitals');
  const dir = projectDir(project.id);
  fs.writeFileSync(path.join(dir, 'Chapter.tex'), 'One\n');
  assert.equal((await call(`/projects/${project.id}/history`)).status, 200); // records Chapter.tex
  const renamed = await call(`${fileUrl(project.id, 'Chapter.tex')}/move`, { method: 'PATCH', body: { newPath: 'chapter.tex' } });
  assert.equal(renamed.status, 200, renamed.text);
  assert.ok(fs.readdirSync(dir).includes('chapter.tex'));

  const versions = (await call(`/projects/${project.id}/history`)).body.data;
  assert.equal(versions[0].trigger, 'renamed', JSON.stringify(versions[0]));
  const detail = await call(`/projects/${project.id}/history/${versions[0].id}`);
  assert.equal(detail.status, 200, detail.text);
  const changed = detail.body.data.changedFiles.map((file) => file.path);
  assert.ok(changed.includes('chapter.tex'), JSON.stringify(changed));
});

test('a project name is one line and a description has a limit', async () => {
  const project = await newProject('Fields');
  const twoLines = await call(`/projects/${project.id}`, { method: 'PUT', body: { name: 'Line one\nLine two' } });
  assert.equal(twoLines.status, 400, twoLines.text);
  const long = await call(`/projects/${project.id}`, { method: 'PUT', body: { description: 'd'.repeat(2001) } });
  assert.equal(long.status, 400, long.text);
  const fine = await call(`/projects/${project.id}`, { method: 'PUT', body: { name: 'Fields two', description: 'd'.repeat(2000) } });
  assert.equal(fine.status, 200, fine.text);
});
