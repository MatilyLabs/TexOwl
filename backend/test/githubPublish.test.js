/**
 * Pushing a project to GitHub, against a fake GitHub API on 127.0.0.1 and
 * bare repositories in a folder standing in for github.com.
 *
 * Checks that a push is one commit on top of what the branch holds, that
 * nothing on the remote is overwritten without the user saying so, that
 * files over GitHub's limit stay local and are named, that the local
 * history is left alone, and that the sign-in never reaches a reply.
 *
 * The server runs with Git settings of the user's that would break or spy
 * on a push (a global pre-push hook that refuses, addresses rewritten to
 * SSH): every push here has to work in spite of them.
 *
 * Run:  node --test test/githubPublish.test.js
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3786;
const BASE = `http://127.0.0.1:${PORT}/api`;
const ROOT = path.join(__dirname, '..', 'data-test-github-publish');
const DATA = path.join(ROOT, 'data');
const REMOTES = path.join(ROOT, 'remotes');
const USER_HOOKS = path.join(ROOT, 'user-hooks');
const HOOK_RAN = path.join(ROOT, 'hook-ran.txt');
const USER_GITCONFIG = path.join(ROOT, 'user.gitconfig');
const defaultBranches = {}; // "owner/name" -> the default branch the fake GitHub reports
const TOKEN = 'gho_publishtoken0123456789abcdefghijklm';
const GIT = process.env.GIT_EXECUTABLE || 'git';
const REFUSED = 200000; // stands in for 100 MB
const WARNED = 50000; // stands in for 50 MB

let server;
let fake;
const replies = []; // every reply text, to check none carries the sign-in

const QUIET = { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
const git = (repo, ...args) => execFileSync(GIT, [`--git-dir=${repo}`, ...args], QUIET).trim();
const remote = (fullName) => path.join(REMOTES, `${fullName}.git`);
const makeRemote = (fullName) => {
  fs.mkdirSync(path.dirname(remote(fullName)), { recursive: true });
  execFileSync(GIT, ['init', '--bare', '--initial-branch=main', remote(fullName)], QUIET);
};
/** A commit made somewhere else (the GitHub web editor, a colleague). */
const commitOutside = (fullName, file, text, message) => {
  const work = fs.mkdtempSync(path.join(ROOT, 'outside-'));
  const run = (...args) => execFileSync(GIT, args, { ...QUIET, cwd: work });
  run('init', '--initial-branch=main', '.');
  try { run('pull', remote(fullName), 'main'); } catch { /* empty repository */ }
  fs.writeFileSync(path.join(work, file), text);
  run('add', '--all');
  run('-c', 'user.name=Someone', '-c', 'user.email=someone@example.invalid', 'commit', '--no-gpg-sign', '-m', message);
  run('push', remote(fullName), 'HEAD:refs/heads/main');
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};
const remoteFiles = (fullName) => git(remote(fullName), 'ls-tree', '-r', '--name-only', 'main').split('\n').filter(Boolean).sort();
const remoteCommits = (fullName) => git(remote(fullName), 'rev-list', 'main').split('\n').filter(Boolean);

const call = async (url, { method = 'GET', body, local = true } = {}) => {
  const resp = await fetch(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(local ? { 'X-TexOwl': '1' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  replies.push(text);
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: resp.status, body: json, text };
};

const newProject = async (name) => {
  const created = await call('/projects', { method: 'POST', body: { name, template: 'article' } });
  assert.equal(created.status, 201, created.text);
  return created.body.data;
};
const save = async (id, name, content) => {
  const saved = await call(`/projects/${id}/files/${name}`, { method: 'PUT', body: { content } });
  assert.equal(saved.status, 200, saved.text);
};
const gh = (id, rest = '') => `/projects/${id}/github${rest}`;
const push = (id, body = {}) => call(gh(id, '/push'), { method: 'POST', body });
const signIn = async () => {
  const started = await call('/github/device', { method: 'POST' });
  assert.equal(started.status, 200, started.text);
  const polled = await call(`/github/device/${started.body.data.id}/poll`, { method: 'POST' });
  assert.equal(polled.body.data.state, 'connected');
};

before(async () => {
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.mkdirSync(REMOTES, { recursive: true });
  makeRemote('octo-test/existing');
  commitOutside('octo-test/existing', 'README.md', '# Already here\n', 'Initial commit');
  makeRemote('octo-test/readonly');

  // The user's own Git settings, as the server's Git sees them.
  const slashes = (folder) => folder.replace(/\\/g, '/');
  const quoted = (text) => `"${text.replace(/\\/g, '\\\\')}"`;
  fs.mkdirSync(USER_HOOKS, { recursive: true });
  fs.writeFileSync(path.join(USER_HOOKS, 'pre-push'), `#!/bin/sh\nenv > "${slashes(HOOK_RAN)}"\nexit 1\n`, { mode: 0o755 });
  fs.writeFileSync(USER_GITCONFIG, [
    '[core]',
    `\thooksPath = ${slashes(USER_HOOKS)}`,
    '[url "ssh://git@nowhere.invalid/"]',
    `\tinsteadOf = ${quoted(REMOTES + path.sep)}`,
    '[url "ssh://git@elsewhere.invalid/"]',
    `\tpushInsteadOf = ${quoted(REMOTES + path.sep)}`,
    '',
  ].join('\n'));

  fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = (obj, status = 200) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      const form = new URLSearchParams(body);
      if (req.url === '/login/device/code') {
        return json({ device_code: 'dev-123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });
      }
      if (req.url === '/login/oauth/access_token') {
        assert.equal(form.get('device_code'), 'dev-123');
        return json({ access_token: TOKEN, token_type: 'bearer', scope: 'repo' });
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json({ message: 'Bad credentials' }, 401);
      if (req.url === '/api/user') {
        return json({ login: 'octo-test', id: 4242, name: 'Octo Test', avatar_url: null, html_url: 'https://github.com/octo-test' });
      }
      if (req.url === '/api/user/repos' && req.method === 'POST') {
        const wanted = JSON.parse(body);
        const fullName = `octo-test/${wanted.name}`;
        if (fs.existsSync(remote(fullName))) {
          return json({ message: 'Repository creation failed.', errors: [{ message: 'name already exists on this account' }] }, 422);
        }
        makeRemote(fullName);
        return json({ full_name: fullName, private: wanted.private, default_branch: 'main', html_url: `https://github.com/${fullName}` }, 201);
      }
      const named = req.url.match(/^\/api\/repos\/([^/]+)\/([^/]+)$/);
      if (named && fs.existsSync(remote(`${named[1]}/${named[2]}`))) {
        return json({
          full_name: `${named[1]}/${named[2]}`,
          private: false,
          default_branch: defaultBranches[`${named[1]}/${named[2]}`] || 'main',
          archived: false,
          permissions: { pull: true, push: named[2] !== 'readonly' },
        });
      }
      return json({ message: 'Not Found' }, 404);
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));

  server = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: DATA,
      NODE_ENV: 'test',
      TEXOWL_GITHUB_CLIENT_ID: 'test-client',
      TEXOWL_TEST_GITHUB: `http://127.0.0.1:${fake.address().port}`,
      TEXOWL_TEST_GITHUB_REMOTES: REMOTES,
      TEXOWL_TEST_GITHUB_REFUSED_BYTES: String(REFUSED),
      TEXOWL_TEST_GITHUB_WARNED_BYTES: String(WARNED),
      GIT_CONFIG_GLOBAL: USER_GITCONFIG,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const deadline = Date.now() + 15000;
  for (;;) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* not up yet */ }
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
  if (fake) await new Promise((r) => fake.close(r));
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test('pushing needs TexOwl itself, a sign-in and a connected repository', async () => {
  const project = await newProject('Guards');
  assert.equal((await call(gh(project.id), { local: false })).status, 403);
  assert.equal((await call(gh(project.id, '/push'), { method: 'POST', local: false })).status, 403);

  const before = await call(gh(project.id));
  assert.equal(before.status, 200, before.text);
  assert.equal(before.body.data.connected, false);
  assert.equal(before.body.data.link, null);

  const signedOut = await call(gh(project.id, '/link'), { method: 'POST', body: { repo: 'octo-test/existing' } });
  assert.equal(signedOut.status, 401);
  assert.equal(signedOut.body.code, 'GITHUB_SIGNED_OUT');
  assert.equal((await push(project.id)).status, 401);

  await signIn();
  const unlinked = await push(project.id);
  assert.equal(unlinked.status, 409);
  assert.equal(unlinked.body.code, 'GITHUB_NOT_LINKED');

  for (const repo of ['', 'no-slash', 'a/b/c', '../x', 'octo-test/..', '-bad/name', 'octo-test/na me']) {
    const refused = await call(gh(project.id, '/link'), { method: 'POST', body: { repo } });
    assert.equal(refused.status, 400, `${repo}: ${refused.text}`);
  }
  assert.equal((await call(gh(project.id, '/link'), { method: 'POST', body: { repo: 'octo-test/nowhere' } })).status, 404);
  assert.equal((await call(gh(project.id, '/link'), { method: 'POST', body: { repo: 'octo-test/readonly' } })).status, 403);
  assert.equal((await call(gh('no-such-project'))).status, 404);
});

test('a new repository receives the project as one commit; later pushes go on top', async () => {
  const project = await newProject('Thesis');
  const linked = await call(gh(project.id, '/link'), { method: 'POST', body: { create: { name: 'thesis', private: true } } });
  assert.equal(linked.status, 200, linked.text);
  assert.deepEqual(
    { repo: linked.body.data.link.repo, branch: linked.body.data.link.branch, private: linked.body.data.link.private },
    { repo: 'octo-test/thesis', branch: 'main', private: true },
  );
  const taken = await call(gh(project.id, '/link'), { method: 'POST', body: { create: { name: 'thesis' } } });
  assert.equal(taken.status, 409, taken.text);

  const state = await call(gh(project.id));
  assert.equal(state.body.data.connected, true);
  assert.equal(state.body.data.user.login, 'octo-test');
  assert.equal(state.body.data.changed, true);
  assert.equal(state.body.data.link.pushedAt, null);

  const preview = await call(gh(project.id, '/preview'));
  assert.equal(preview.status, 200, preview.text);
  assert.ok(preview.body.data.files >= 1);
  assert.deepEqual(preview.body.data.skipped, []);

  const first = await push(project.id, { message: 'First version' });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.body.data.pushed, true);
  assert.equal(first.body.data.files, preview.body.data.files);
  const repo = 'octo-test/thesis';
  assert.equal(remoteCommits(repo).length, 1);
  assert.equal(remoteCommits(repo)[0], first.body.data.commit);
  assert.ok(remoteFiles(repo).includes('main.tex'));
  assert.equal(remoteFiles(repo).length, first.body.data.files);
  assert.equal(git(remote(repo), 'log', '-1', '--format=%an <%ae> %s', 'main'), 'Octo Test <4242+octo-test@users.noreply.github.com> First version');
  assert.equal(
    git(remote(repo), 'show', 'main:main.tex'),
    fs.readFileSync(path.join(DATA, 'projects', project.id, 'main.tex'), 'utf8').trim(),
  );

  const after = await call(gh(project.id));
  assert.equal(after.body.data.changed, false);
  assert.ok(after.body.data.link.pushedAt);

  const again = await push(project.id);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.data.pushed, false, 'nothing changed: nothing is pushed');
  assert.equal(remoteCommits(repo).length, 1);

  await save(project.id, 'main.tex', '\\documentclass{article}\n\\begin{document}\nSecond.\n\\end{document}\n');
  assert.equal((await call(gh(project.id))).body.data.changed, true);
  const second = await push(project.id, { message: '  ' });
  assert.equal(second.status, 200, second.text);
  assert.equal(second.body.data.pushed, true);
  const commits = remoteCommits(repo);
  assert.equal(commits.length, 2);
  assert.equal(commits[0], second.body.data.commit);
  assert.equal(commits[1], first.body.data.commit, 'the first commit is the parent of the second');
  assert.match(git(remote(repo), 'show', 'main:main.tex'), /Second\./);
  assert.equal(git(remote(repo), 'log', '-1', '--format=%s', 'main'), 'Update from TexOwl');
  git(remote(repo), 'fsck', '--strict');
});

test('files over GitHub\'s limit stay local and are named; the history keeps them', async () => {
  const project = await newProject('Large');
  await call(gh(project.id, '/link'), { method: 'POST', body: { create: { name: 'large' } } });
  await save(project.id, 'data/big.txt', 'x'.repeat(REFUSED + 1000));
  await save(project.id, 'medium.txt', 'y'.repeat(WARNED + 1000));
  await save(project.id, 'small.txt', 'z');

  const preview = await call(gh(project.id, '/preview'));
  assert.deepEqual(preview.body.data.skipped, [{ path: 'data/big.txt', bytes: REFUSED + 1000, reason: 'too-large' }]);
  assert.deepEqual(preview.body.data.large, [{ path: 'medium.txt', bytes: WARNED + 1000 }]);

  const pushed = await push(project.id);
  assert.equal(pushed.status, 200, pushed.text);
  assert.equal(pushed.body.data.pushed, true);
  assert.deepEqual(pushed.body.data.skipped.map((item) => item.path), ['data/big.txt']);
  const files = remoteFiles('octo-test/large');
  assert.ok(!files.includes('data/big.txt'), 'the large file is not on the remote');
  assert.ok(files.includes('medium.txt') && files.includes('small.txt') && files.includes('main.tex'));
  git(remote('octo-test/large'), 'fsck', '--strict');

  // Still in the project and in its local history.
  assert.equal(fs.statSync(path.join(DATA, 'projects', project.id, 'data', 'big.txt')).size, REFUSED + 1000);
  const history = path.join(DATA, 'repositories', `${project.id}.git`);
  assert.ok(git(history, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').includes('data/big.txt'));
  assert.equal(git(history, 'diff-index', '--cached', '--name-only', 'HEAD'), '', 'the history index is untouched');
  assert.equal(git(history, 'for-each-ref'), git(history, 'for-each-ref', 'refs/heads'), 'no new references in the history');

  const again = await push(project.id);
  assert.equal(again.body.data.pushed, false, 'the same content is not pushed twice');
  await save(project.id, 'small.txt', 'changed');
  const next = await push(project.id);
  assert.equal(next.body.data.pushed, true);
  assert.equal(remoteCommits('octo-test/large').length, 2);
  assert.ok(!remoteFiles('octo-test/large').includes('data/big.txt'));
});

test('content on GitHub that TexOwl did not push is never replaced without asking', async () => {
  // A repository that already has content.
  const project = await newProject('Existing');
  const linked = await call(gh(project.id, '/link'), { method: 'POST', body: { repo: 'https://github.com/octo-test/existing.git' } });
  assert.equal(linked.status, 200, linked.text);
  assert.equal(linked.body.data.link.repo, 'octo-test/existing');
  const before = remoteCommits('octo-test/existing');

  const asked = await push(project.id);
  assert.equal(asked.status, 409, asked.text);
  assert.equal(asked.body.code, 'GITHUB_REMOTE_CHANGED');
  assert.deepEqual(remoteCommits('octo-test/existing'), before, 'nothing was pushed');

  const agreed = await push(project.id, { replaceRemote: true });
  assert.equal(agreed.status, 200, agreed.text);
  let commits = remoteCommits('octo-test/existing');
  assert.equal(commits.length, 2);
  assert.equal(commits[1], before[0], 'what was there stays in the repository\'s history');
  assert.ok(!remoteFiles('octo-test/existing').includes('README.md'), 'the branch now holds the project');

  // Someone commits on GitHub after TexOwl's push.
  commitOutside('octo-test/existing', 'notes.md', 'From elsewhere\n', 'Edit on GitHub');
  await save(project.id, 'main.tex', '\\documentclass{article}\n\\begin{document}\nMine.\n\\end{document}\n');
  const outside = remoteCommits('octo-test/existing')[0];
  const second = await push(project.id);
  assert.equal(second.status, 409, second.text);
  assert.equal(second.body.code, 'GITHUB_REMOTE_CHANGED');
  assert.equal(remoteCommits('octo-test/existing')[0], outside);

  const replaced = await push(project.id, { replaceRemote: true });
  assert.equal(replaced.status, 200, replaced.text);
  commits = remoteCommits('octo-test/existing');
  assert.equal(commits.length, 4);
  assert.equal(commits[1], outside, 'the outside commit is the parent, not thrown away');
  assert.match(git(remote('octo-test/existing'), 'show', 'main:main.tex'), /Mine\./);
  git(remote('octo-test/existing'), 'fsck', '--strict');

  // Afterwards pushes are ordinary again.
  await save(project.id, 'main.tex', '\\documentclass{article}\n\\begin{document}\nMine again.\n\\end{document}\n');
  assert.equal((await push(project.id)).status, 200);
});

test('a branch renamed on GitHub is followed, not made a second time', async () => {
  const project = await newProject('Renamed');
  await call(gh(project.id, '/link'), { method: 'POST', body: { create: { name: 'renamed' } } });
  const first = await push(project.id);
  assert.equal(first.status, 200, first.text);
  const repo = 'octo-test/renamed';
  const branches = () => git(remote(repo), 'for-each-ref', '--format=%(refname)', 'refs/heads').split('\n').filter(Boolean).sort();
  const rename = (from, to, commit) => {
    git(remote(repo), 'update-ref', `refs/heads/${to}`, commit);
    git(remote(repo), 'update-ref', '-d', `refs/heads/${from}`);
    git(remote(repo), 'symbolic-ref', 'HEAD', `refs/heads/${to}`);
    defaultBranches[repo] = to;
  };
  const text = (line) => `\\documentclass{article}\n\\begin{document}\n${line}\n\\end{document}\n`;

  // main becomes trunk on GitHub, with the commit TexOwl pushed: no question, one branch.
  rename('main', 'trunk', first.body.data.commit);
  await save(project.id, 'main.tex', text('After the rename.'));
  const second = await push(project.id);
  assert.equal(second.status, 200, second.text);
  assert.equal(second.body.data.pushed, true);
  assert.equal(second.body.data.link.branch, 'trunk');
  assert.deepEqual(branches(), ['refs/heads/trunk']);
  assert.equal(git(remote(repo), 'rev-parse', 'trunk'), second.body.data.commit);
  assert.equal(git(remote(repo), 'rev-parse', 'trunk^'), first.body.data.commit, 'on top of what was pushed before');

  // Renamed again, and someone committed there meanwhile: followed, and asked first.
  const elsewhere = git(remote(repo), '-c', 'user.name=Someone', '-c', 'user.email=someone@example.invalid',
    'commit-tree', `${first.body.data.commit}^{tree}`, '-p', second.body.data.commit, '-m', 'Made on github.com');
  rename('trunk', 'release', elsewhere);
  await save(project.id, 'main.tex', text('After the second rename.'));
  const asked = await push(project.id);
  assert.equal(asked.status, 409, asked.text);
  assert.equal(asked.body.code, 'GITHUB_REMOTE_CHANGED');
  assert.ok(asked.body.message.includes('release'), asked.text);
  assert.deepEqual(branches(), ['refs/heads/release']);
  assert.equal(git(remote(repo), 'rev-parse', 'release'), elsewhere);

  const onTop = await push(project.id, { replaceRemote: true });
  assert.equal(onTop.status, 200, onTop.text);
  assert.deepEqual(branches(), ['refs/heads/release']);
  assert.equal(git(remote(repo), 'rev-parse', 'release^'), elsewhere, 'their commit stays in the history');
});

test('a project that is a Git repository of the user\'s own is not pushed by TexOwl', async () => {
  const project = await newProject('Own repository');
  await call(gh(project.id, '/link'), { method: 'POST', body: { create: { name: 'own' } } });
  fs.mkdirSync(path.join(DATA, 'projects', project.id, '.git'));
  fs.writeFileSync(path.join(DATA, 'projects', project.id, '.git', 'HEAD'), 'ref: refs/heads/main\n');

  const state = await call(gh(project.id));
  assert.equal(state.body.data.ownRepository, true);
  const refused = await push(project.id);
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.code, 'GITHUB_OWN_REPOSITORY');
  assert.equal((await call(gh(project.id, '/preview'))).status, 409);
  assert.throws(() => remoteCommits('octo-test/own'), 'nothing reached the remote');
});

test('disconnecting and deleting leave nothing behind, and no reply carried the sign-in', async () => {
  const project = await newProject('Leaving');
  await call(gh(project.id, '/link'), { method: 'POST', body: { create: { name: 'leaving' } } });
  assert.equal((await push(project.id)).status, 200);
  const publish = path.join(DATA, 'github', `${project.id}.git`);
  assert.ok(fs.existsSync(publish));

  const unlinked = await call(gh(project.id, '/link'), { method: 'DELETE' });
  assert.equal(unlinked.status, 200, unlinked.text);
  assert.equal((await call(gh(project.id))).body.data.link, null);
  assert.ok(!fs.existsSync(publish), 'the push repository is removed with the connection');
  assert.equal(remoteCommits('octo-test/leaving').length, 1, 'the repository on GitHub is not touched');

  // Connecting again to the repository TexOwl pushed to: same content, nothing to ask.
  await call(gh(project.id, '/link'), { method: 'POST', body: { repo: 'octo-test/leaving' } });
  const same = await push(project.id);
  assert.equal(same.status, 200, same.text);
  assert.equal(same.body.data.pushed, false);

  assert.ok((await call(`/projects/${project.id}`, { method: 'DELETE' })).status < 300);
  assert.ok(!fs.existsSync(publish));

  // The repository was deleted on GitHub: said plainly, and the project is untouched.
  const gone = await newProject('Gone');
  await call(gh(gone.id, '/link'), { method: 'POST', body: { create: { name: 'gone' } } });
  assert.equal((await push(gone.id)).status, 200);
  fs.rmSync(remote('octo-test/gone'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await save(gone.id, 'main.tex', '\\documentclass{article}\n\\begin{document}\nStill here.\n\\end{document}\n');
  const missing = await push(gone.id);
  assert.equal(missing.status, 404, missing.text);
  assert.ok(missing.body.message.includes('octo-test/gone'), missing.text);
  assert.match(fs.readFileSync(path.join(DATA, 'projects', gone.id, 'main.tex'), 'utf8'), /Still here\./);
  assert.equal((await call(gh(gone.id))).body.data.changed, true, 'still waiting to be pushed');

  const other = await newProject('Signed out');
  await call(gh(other.id, '/link'), { method: 'POST', body: { create: { name: 'signed-out' } } });
  assert.equal((await call('/github/disconnect', { method: 'POST' })).status, 200);
  const refused = await push(other.id);
  assert.equal(refused.status, 401);
  assert.equal(refused.body.code, 'GITHUB_SIGNED_OUT');

  assert.ok(!fs.existsSync(HOOK_RAN), 'a Git hook of the user\'s never ran inside a push, so it never saw the sign-in');

  const basic = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  for (const text of replies) {
    assert.ok(!text.includes(TOKEN) && !text.includes(basic), 'no reply carries the sign-in');
    assert.ok(!text.includes(REMOTES) && !text.includes(DATA), 'no reply carries a folder of this computer');
  }
});
