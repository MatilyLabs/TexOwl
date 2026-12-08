import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data-history-test');
process.env.DATA_DIR = testDir;
process.env.TEXOWL_OBJECT_STORE = 'filesystem';
process.env.TEXOWL_HISTORY_IDLE_MS = '5000';
process.env.TEXOWL_BACKUP_DELAY_MS = '5000';

const projectId = 'history-test-project';
let history;

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(testDir, 'projects', projectId), { recursive: true });
  fs.writeFileSync(path.join(testDir, 'projects', projectId, 'main.tex'), 'Version one\n', 'utf8');
  history = await import('../src/services/historyService.js');
});

after(async () => {
  try { await history?.removeProjectHistory(projectId); } catch {}
  fs.rmSync(testDir, { recursive: true, force: true });
});

test('mandatory Git history creates, compares, names, restores, and backs up revisions', async () => {
  await history.ensureProjectHistory(projectId);
  let revisions = await history.listProjectHistory(projectId);
  assert.equal(revisions.length, 1);
  assert.equal(revisions[0].trigger, 'project-created');

  fs.writeFileSync(path.join(testDir, 'projects', projectId, 'main.tex'), 'Version two\n', 'utf8');
  fs.writeFileSync(path.join(testDir, 'projects', projectId, 'chapter.tex'), 'Chapter\n', 'utf8');
  const editedId = await history.checkpointProject(projectId, {
    trigger: 'manual',
    message: 'Edit the paper',
  });

  const edited = await history.getProjectRevision(projectId, editedId);
  assert.deepEqual(edited.changedFiles.map((file) => file.path).sort(), ['chapter.tex', 'main.tex']);
  assert.equal(await history.getRevisionFile(projectId, editedId, 'main.tex'), 'Version two\n');

  const namedId = await history.checkpointProject(projectId, {
    trigger: 'named-version',
    label: 'Supervisor draft',
    message: 'Version: Supervisor draft',
    allowEmpty: true,
  });
  const named = await history.getProjectRevision(projectId, namedId);
  assert.equal(named.label, 'Supervisor draft');
  assert.equal(named.changedFiles.length, 0);

  fs.writeFileSync(path.join(testDir, 'projects', projectId, 'main.tex'), 'Version three\n', 'utf8');
  fs.rmSync(path.join(testDir, 'projects', projectId, 'chapter.tex'));
  await history.checkpointProject(projectId, { trigger: 'manual', message: 'Later edit' });

  const diff = await history.getRevisionDiff(projectId, editedId, 'main.tex');
  assert.match(diff.patch, /Version three/);

  const restored = await history.restoreProjectRevision(projectId, editedId);
  assert.equal(restored.generation, 1);
  assert.equal(fs.readFileSync(path.join(testDir, 'projects', projectId, 'main.tex'), 'utf8'), 'Version two\n');
  assert.equal(fs.readFileSync(path.join(testDir, 'projects', projectId, 'chapter.tex'), 'utf8'), 'Chapter\n');

  const backup = await history.backupProjectRepository(projectId);
  assert.equal(backup.driver, 'filesystem');
  assert.ok(backup.size > 0);
  assert.ok(fs.existsSync(path.join(testDir, 'object-store', 'repositories', projectId, 'latest.bundle')));
  assert.ok(fs.existsSync(path.join(testDir, 'object-store', 'repositories', projectId, 'latest.json')));

  revisions = await history.listProjectHistory(projectId);
  assert.equal(revisions[0].trigger, 'project-restored');
  assert.ok(revisions.some((revision) => revision.trigger === 'pre-restore'));
});

test('restoring a version that held a folder as a repository link keeps the folder\'s files', async () => {
  const { execFileSync } = await import('node:child_process');
  const { repositoryPath } = await import('../src/config/paths.js');
  const id = 'history-link-project';
  const dir = path.join(testDir, 'projects', id);
  fs.mkdirSync(path.join(dir, 'figs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.tex'), 'Old\n');
  fs.writeFileSync(path.join(dir, 'figs', 'a.tex'), 'Figure\n');
  await history.ensureProjectHistory(id);

  // A version as older TexOwl made it: "figs", a Git repository of its own,
  // recorded as one link to a commit instead of its files.
  const scratch = {
    ...process.env,
    GIT_INDEX_FILE: path.join(testDir, 'old-index'),
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (...args) => execFileSync('git', [`--git-dir=${repositoryPath(id)}`, `--work-tree=${dir}`, ...args], { encoding: 'utf8', env: scratch }).trim();
  git('read-tree', 'HEAD');
  git('update-index', '--force-remove', '--', 'figs/a.tex');
  git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},figs`);
  const old = git('commit-tree', git('write-tree'), '-p', 'HEAD', '-m', 'Old version');
  git('update-ref', 'refs/heads/main', old);

  // Since then the files are recorded one by one, and the text has changed.
  fs.writeFileSync(path.join(dir, 'main.tex'), 'New\n');
  const later = await history.checkpointProject(id, { trigger: 'manual', message: 'After the upgrade' });
  const recorded = (await history.getProjectRevision(id, later)).changedFiles.map((file) => file.path);
  assert.ok(recorded.includes('figs/a.tex'), JSON.stringify(recorded));

  await history.restoreProjectRevision(id, old);
  assert.equal(fs.readFileSync(path.join(dir, 'main.tex'), 'utf8'), 'Old\n');
  assert.equal(fs.readFileSync(path.join(dir, 'figs', 'a.tex'), 'utf8'), 'Figure\n', 'the folder\'s files stay');
  const after = await history.listProjectHistory(id);
  const restore = await history.getProjectRevision(id, after[0].id);
  assert.deepEqual(restore.changedFiles.map((file) => file.path), ['main.tex']);
  await history.removeProjectHistory(id);
});

test('a version of a file that is not UTF-8 text is not shown as text', async () => {
  const id = 'history-bytes-project';
  const dir = path.join(testDir, 'projects', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.tex'), Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a])); // "Café" in Latin-1
  await history.ensureProjectHistory(id);
  const [first] = await history.listProjectHistory(id);
  await assert.rejects(
    history.getRevisionFile(id, first.id, 'main.tex'),
    (error) => error.status === 415 && error.code === 'NOT_UTF8',
  );
  await history.removeProjectHistory(id);
});
