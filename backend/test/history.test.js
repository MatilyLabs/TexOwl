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
