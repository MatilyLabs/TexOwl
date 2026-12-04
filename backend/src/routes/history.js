import express from 'express';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/database.js';
import { projectPath } from '../config/paths.js';
import { validateProject } from '../middleware/validateProject.js';
import { TEXT_EXTENSIONS, validateRelativePath } from '../security/filePolicy.js';
import {
  backupProjectRepository,
  checkpointProject,
  createRevisionArchive,
  flushProjectCheckpoint,
  getProjectHistoryState,
  getProjectRevision,
  getRevisionDiff,
  getRevisionFile,
  listProjectHistory,
  restoreProjectRevision,
} from '../services/historyService.js';

const router = express.Router({ mergeParams: true });
router.use(validateProject);

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function rebuildFileMetadata(projectId) {
  const root = projectPath(projectId);
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === '.DS_Store') continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) {
        files.push({
          path: path.relative(root, absolute).replace(/\\/g, '/'),
          size: fs.statSync(absolute).size,
        });
      }
    }
  };
  walk(root);

  const replace = db.transaction(() => {
    db.prepare('DELETE FROM files WHERE project_id = ?').run(projectId);
    const insert = db.prepare(
      'INSERT INTO files (id, project_id, path, type, size_bytes) VALUES (?, ?, ?, ?, ?)',
    );
    for (const file of files) insert.run(uuidv4(), projectId, file.path, 'file', file.size);

    const project = db.prepare('SELECT main_file FROM projects WHERE id = ?').get(projectId);
    let mainFile = project?.main_file;
    if (!files.some((file) => file.path === mainFile)) {
      mainFile = files.find((file) => file.path.toLowerCase() === 'main.tex')?.path
        || files.find((file) => path.extname(file.path).toLowerCase() === '.tex')?.path
        || mainFile;
    }
    db.prepare('UPDATE projects SET main_file = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(mainFile, projectId);
  });
  replace();
  return files.map((file) => file.path);
}

router.get('/state', asyncRoute(async (req, res) => {
  res.json({ data: await getProjectHistoryState(req.project.id) });
}));

router.get('/', asyncRoute(async (req, res) => {
  await flushProjectCheckpoint(req.project.id, {
    trigger: 'history-opened',
    message: 'Checkpoint before viewing history',
  });
  const revisions = await listProjectHistory(req.project.id, { limit: req.query.limit });
  res.json({ data: revisions });
}));

router.post('/checkpoints', asyncRoute(async (req, res) => {
  const label = typeof req.body.label === 'string' ? req.body.label.trim() : '';
  if (label.length > 100) {
    return res.status(400).json({ error: true, message: 'Version names must be 100 characters or fewer.' });
  }
  const revision = await checkpointProject(req.project.id, {
    trigger: label ? 'named-version' : 'manual',
    label: label || null,
    message: label ? `Version: ${label}` : 'Manual checkpoint',
    allowEmpty: Boolean(label),
  });
  res.status(201).json({ data: await getProjectRevision(req.project.id, revision) });
}));

router.post('/backup', asyncRoute(async (req, res) => {
  res.json({ data: await backupProjectRepository(req.project.id) });
}));

router.get('/:revision/file', asyncRoute(async (req, res) => {
  const relativePath = String(req.query.path || '');
  const validation = validateRelativePath(relativePath, { kind: 'file', requireAllowedExtension: false });
  if (!validation.ok || !TEXT_EXTENSIONS.has(validation.extension)) {
    return res.status(400).json({ error: true, message: 'Only historical text files can be opened in the editor.' });
  }
  const content = await getRevisionFile(req.project.id, req.params.revision, validation.path);
  res.json({ data: { path: validation.path, content } });
}));

router.get('/:revision/diff', asyncRoute(async (req, res) => {
  const relativePath = typeof req.query.path === 'string' && req.query.path ? req.query.path : null;
  res.json({ data: await getRevisionDiff(req.project.id, req.params.revision, relativePath) });
}));

router.get('/:revision/download', asyncRoute(async (req, res, next) => {
  const archive = await createRevisionArchive(req.project.id, req.params.revision);
  res.download(archive, `texowl-${req.params.revision.slice(0, 8)}.zip`, (error) => {
    fs.rmSync(archive, { force: true });
    if (error) next(error);
  });
}));

router.post('/:revision/restore', asyncRoute(async (req, res) => {
  const relativePath = typeof req.body.path === 'string' && req.body.path ? req.body.path : null;
  const result = await restoreProjectRevision(req.project.id, req.params.revision, relativePath);
  const files = rebuildFileMetadata(req.project.id);
  res.json({ data: { ...result, files, path: relativePath } });
}));

router.get('/:revision', asyncRoute(async (req, res) => {
  res.json({ data: await getProjectRevision(req.project.id, req.params.revision) });
}));

export default router;
