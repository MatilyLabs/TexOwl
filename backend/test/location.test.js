/**
 * Projects saved in a folder the user chose, and TexOwl without Git.
 *
 * Starts the real server twice with isolated data folders: once normally,
 * once with Git made unavailable.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', 'data-test-location');
const servers = [];

async function startServer(port, name, extraEnv = {}) {
  const dataDir = path.join(ROOT, name, 'data');
  fs.rmSync(path.join(ROOT, name), { recursive: true, force: true });
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, NODE_ENV: 'production', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  servers.push(child);
  const base = `http://127.0.0.1:${port}/api`;
  const deadline = Date.now() + 15000;
  for (;;) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('Server did not start within 15s');
    await new Promise((r) => setTimeout(r, 250));
  }
  const call = async (url, { method = 'GET', body, local = true } = {}) => {
    const resp = await fetch(`${base}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(local ? { 'X-TexOwl': '1' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await resp.text();
    return { status: resp.status, body: text ? JSON.parse(text) : null };
  };
  return { call, dataDir, home: path.join(ROOT, name) };
}

after(async () => {
  // Wait for each server to exit: Windows keeps its database file locked.
  await Promise.all(servers.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill();
  })));
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test('a project can live in a folder the user chose, and removing it keeps the folder', async () => {
  const { call, home } = await startServer(3796, 'chosen');
  const papers = path.join(home, 'My Papers');
  fs.mkdirSync(papers, { recursive: true });

  // Only TexOwl's own page may write outside the data folder.
  const foreign = await call('/projects', { method: 'POST', local: false, body: { name: 'Thesis', location: papers } });
  assert.equal(foreign.status, 403);

  const created = await call('/projects', { method: 'POST', body: { name: 'Thesis: draft', template: 'article', location: papers } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const project = created.body.data;
  const folder = path.join(papers, 'Thesis draft');
  assert.equal(path.resolve(project.location), path.resolve(folder));
  assert.ok(fs.existsSync(path.join(folder, 'main.tex')), 'template files are written in the chosen folder');

  // A second project with the same name gets its own folder.
  const second = await call('/projects', { method: 'POST', body: { name: 'Thesis: draft', template: 'blank', location: papers } });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(path.resolve(second.body.data.location), path.resolve(`${folder} (2)`));

  // Edits made outside TexOwl show up, and TexOwl's saves land in the folder.
  fs.writeFileSync(path.join(folder, 'notes.tex'), 'Outside edit');
  const tree = await call(`/projects/${project.id}/files`);
  assert.ok(JSON.stringify(tree.body).includes('notes.tex'));

  // Cloud sync leaves it alone: the files already are in the user's folder.
  const sync = await call(`/sync/projects/${project.id}`);
  assert.equal(sync.status, 200);
  assert.equal(sync.body.data.ownFolder, true);

  const removed = await call(`/projects/${project.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 204);
  assert.ok(fs.existsSync(path.join(folder, 'main.tex')), 'the user\'s folder is never deleted');
  assert.ok(fs.existsSync(path.join(folder, 'notes.tex')));
});

test('a chosen folder must exist, be absolute and lie outside TexOwl\'s data folder', async () => {
  const { call, dataDir } = await startServer(3795, 'invalid');
  const relative = await call('/projects', { method: 'POST', body: { name: 'A', location: 'papers' } });
  assert.equal(relative.status, 400);
  assert.match(relative.body.message, /full folder path/);

  const missing = await call('/projects', { method: 'POST', body: { name: 'A', location: path.join(dataDir, '..', 'nope') } });
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /does not exist/);

  const insideData = await call('/projects', { method: 'POST', body: { name: 'A', location: dataDir } });
  assert.equal(insideData.status, 400);
  assert.match(insideData.body.message, /outside TexOwl/);
});

test('without Git, projects still work and history explains what is missing', async () => {
  const { call } = await startServer(3794, 'nogit', { GIT_EXECUTABLE: path.join(ROOT, 'no-such-git', 'git.exe') });
  const created = await call('/projects', { method: 'POST', body: { name: 'No Git', template: 'article' } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.data.id;

  const tree = await call(`/projects/${id}/files`);
  assert.equal(tree.status, 200);

  const history = await call(`/projects/${id}/history`);
  assert.equal(history.status, 503);
  assert.equal(history.body.code, 'HISTORY_UNAVAILABLE');
  assert.match(history.body.message, /needs Git/);
});
