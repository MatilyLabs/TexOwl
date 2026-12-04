/**
 * "Sign in with GitHub" (device flow) against a fake GitHub on 127.0.0.1.
 *
 * Checks the local-only guard, the not-configured state, a full sign-in,
 * that the token is stored encrypted (never in plain text, never sent to
 * the page), that it survives a restart only with the same keychain key,
 * and that disconnecting removes it.
 */
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', 'data-test-github');
const TOKEN = 'gho_testtoken0123456789abcdefghijklmnop';
const KEY = crypto.randomBytes(32).toString('hex');
const running = new Set();
let fake;
let fakeBase;

before(async () => {
  fs.rmSync(ROOT, { recursive: true, force: true });
  fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = (obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      const form = new URLSearchParams(body);
      if (req.url === '/login/device/code') {
        assert.equal(form.get('client_id'), 'test-client');
        assert.equal(form.get('scope'), 'repo');
        return json({ device_code: 'dev-123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });
      }
      if (req.url === '/login/oauth/access_token') {
        assert.equal(form.get('device_code'), 'dev-123');
        return json({ access_token: TOKEN, token_type: 'bearer', scope: 'repo' });
      }
      if (req.url === '/api/user') {
        if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.statusCode = 401; return json({ message: 'Bad credentials' }); }
        return json({ login: 'octo-test', name: 'Octo Test', avatar_url: 'https://avatars.example/1', html_url: 'https://github.com/octo-test' });
      }
      if (req.url.startsWith('/api/user/repos')) {
        return json([{ full_name: 'octo-test/thesis', private: true, html_url: 'https://github.com/octo-test/thesis', default_branch: 'main', pushed_at: '2026-01-01T00:00:00Z' }]);
      }
      res.statusCode = 404;
      json({ message: 'Not Found' });
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeBase = `http://127.0.0.1:${fake.address().port}`;
});

async function startServer(port, name, extraEnv = {}) {
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: path.join(ROOT, name), NODE_ENV: 'production', TEXOWL_TEST_GITHUB: fakeBase, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  running.add(child);
  child.once('exit', () => running.delete(child));
  const base = `http://127.0.0.1:${port}/api`;
  const deadline = Date.now() + 15000;
  for (;;) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('Server did not start within 15s');
    await new Promise((r) => setTimeout(r, 250));
  }
  const call = async (url, { method = 'GET', local = true } = {}) => {
    const resp = await fetch(`${base}${url}`, { method, headers: local ? { 'X-TexOwl': '1' } : {} });
    const text = await resp.text();
    return { status: resp.status, body: text ? JSON.parse(text) : null, text };
  };
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill();
  });
  return { call, stop };
}

after(async () => {
  await Promise.all([...running].map((child) => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill();
  })));
  await new Promise((r) => fake.close(r));
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test('GitHub sign-in is local-only and hidden when no Client ID is set', async () => {
  const { call, stop } = await startServer(3793, 'unconfigured', { TEXOWL_GITHUB_CLIENT_ID: '' });
  try {
    assert.equal((await call('/github', { local: false })).status, 403);
    const status = await call('/github');
    assert.equal(status.status, 200);
    assert.equal(status.body.data.configured, false);
    assert.equal(status.body.data.connected, false);
    const started = await call('/github/device', { method: 'POST' });
    assert.equal(started.status, 501);
    assert.equal(started.body.code, 'GITHUB_NOT_CONFIGURED');
  } finally {
    await stop();
  }
});

test('device flow connects, stores the token encrypted, and survives a restart with the same key', async () => {
  const env = { TEXOWL_GITHUB_CLIENT_ID: 'test-client', TEXOWL_VAULT_KEY: KEY };
  const accountFile = path.join(ROOT, 'flow', 'github-account.json');

  let server = await startServer(3792, 'flow', env);
  try {
    const started = await server.call('/github/device', { method: 'POST' });
    assert.equal(started.status, 200);
    assert.equal(started.body.data.userCode, 'ABCD-1234');
    assert.ok(!('deviceCode' in started.body.data), 'the device code stays on the server');

    const polled = await server.call(`/github/device/${started.body.data.id}/poll`, { method: 'POST' });
    assert.equal(polled.body.data.state, 'connected');
    assert.equal(polled.body.data.user.login, 'octo-test');

    const status = await server.call('/github');
    assert.equal(status.body.data.connected, true);
    assert.equal(status.body.data.persistent, true);
    assert.ok(!status.text.includes(TOKEN), 'the token is never sent to the page');

    const repos = await server.call('/github/repos');
    assert.equal(repos.body.data[0].fullName, 'octo-test/thesis');
    assert.ok(!repos.text.includes(TOKEN));

    const stored = fs.readFileSync(accountFile, 'utf8');
    assert.ok(!stored.includes(TOKEN) && !stored.includes('octo-test'), 'stored encrypted');
  } finally {
    await server.stop();
  }

  // Same keychain key: still signed in.
  server = await startServer(3792, 'flow', env);
  try {
    assert.equal((await server.call('/github')).body.data.connected, true);
  } finally {
    await server.stop();
  }

  // A different key (keychain reset, or another user): the file is useless.
  server = await startServer(3792, 'flow', { ...env, TEXOWL_VAULT_KEY: crypto.randomBytes(32).toString('hex') });
  try {
    assert.equal((await server.call('/github')).body.data.connected, false);
  } finally {
    await server.stop();
  }

  // Disconnect removes the stored sign-in.
  server = await startServer(3792, 'flow', env);
  try {
    assert.equal((await server.call('/github')).body.data.connected, true);
    assert.equal((await server.call('/github/disconnect', { method: 'POST' })).status, 200);
    assert.equal((await server.call('/github')).body.data.connected, false);
    assert.equal(fs.existsSync(accountFile), false);
  } finally {
    await server.stop();
  }
});

test('without a keychain key the sign-in is kept in memory only', async () => {
  const { call, stop } = await startServer(3791, 'memory', { TEXOWL_GITHUB_CLIENT_ID: 'test-client', TEXOWL_VAULT_KEY: '' });
  try {
    const started = await call('/github/device', { method: 'POST' });
    const polled = await call(`/github/device/${started.body.data.id}/poll`, { method: 'POST' });
    assert.equal(polled.body.data.state, 'connected');
    const status = await call('/github');
    assert.equal(status.body.data.connected, true);
    assert.equal(status.body.data.persistent, false);
    assert.equal(fs.existsSync(path.join(ROOT, 'memory', 'github-account.json')), false);
  } finally {
    await stop();
  }
});
