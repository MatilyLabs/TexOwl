/**
 * Cloud folder sync API.
 *
 *   GET  /api/sync                          settings, detected cloud folders, projects
 *   POST /api/sync/settings                 { root?, newProjects?, includePdf?, includeHistory? }
 *   POST /api/sync/disconnect               stop syncing (folders are kept)
 *   POST /api/sync/all                      sync every enabled project now
 *   GET  /api/sync/projects/:id             status incl. changes made in the folder
 *   POST /api/sync/projects/:id             { enabled? } then sync now
 *   POST /api/sync/projects/:id/resolve     { paths, action: 'import'|'keep' }
 *   POST /api/sync/projects/:id/open        show the folder in the file manager
 *
 * Writes touch folders outside TexOwl's data directory, so every non-GET
 * request must come from TexOwl's own page (guardWrites).
 */
import express from 'express';
import { guardWrites } from '../middleware/localAction.js';
import { validateProject } from '../middleware/validateProject.js';
import { detectCloudFolders } from '../services/cloudFolders.js';
import {
  getSyncSettings, inspectProject, listProjectSync, openProjectFolder, resolveChanges,
  setProjectSyncEnabled, syncAllProjects, syncProject, updateSyncSettings,
} from '../services/syncService.js';

const router = express.Router();
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, err) => res.status(err.status || 400).json({ error: true, message: err.message });

router.use(guardWrites);

router.get('/', (req, res) => {
  res.json({ data: { settings: getSyncSettings(), detected: detectCloudFolders(), projects: listProjectSync() } });
});

router.post('/settings', route(async (req, res) => {
  const body = req.body || {};
  const bool = (v) => (v === undefined ? undefined : Boolean(v));
  let settings;
  try {
    settings = updateSyncSettings({
      root: body.root === undefined ? undefined : String(body.root),
      newProjects: bool(body.newProjects),
      includePdf: bool(body.includePdf),
      includeHistory: bool(body.includeHistory),
    });
  } catch (err) {
    return fail(res, err);
  }
  // Fill the folder in the background; the page polls GET /api/sync
  syncAllProjects().catch((e) => console.error('[sync]', e.message));
  res.json({ data: { settings } });
}));

router.post('/disconnect', (req, res) => {
  res.json({ data: { settings: updateSyncSettings({ root: null }) } });
});

router.post('/all', route(async (req, res) => {
  const results = await syncAllProjects();
  res.json({ data: { results: results.map(({ id, error, pending }) => ({ id, error: error || null, pending: pending?.length || 0 })) } });
}));

router.get('/projects/:id', validateProject, route(async (req, res) => {
  res.json({ data: await inspectProject(req.project.id) });
}));

router.post('/projects/:id', validateProject, route(async (req, res) => {
  if (typeof req.body?.enabled === 'boolean') setProjectSyncEnabled(req.project.id, req.body.enabled);
  res.json({ data: await syncProject(req.project.id) });
}));

router.post('/projects/:id/resolve', validateProject, route(async (req, res) => {
  const { paths, action } = req.body || {};
  if (!['import', 'keep'].includes(action) || !Array.isArray(paths) || !paths.length || paths.length > 500) {
    return res.status(400).json({ error: true, message: 'Choose files and import or keep.' });
  }
  try {
    res.json({ data: await resolveChanges(req.project.id, paths.map(String), action) });
  } catch (err) {
    fail(res, err);
  }
}));

router.post('/projects/:id/open', validateProject, (req, res) => {
  try {
    res.json({ data: { folder: openProjectFolder(req.project.id) } });
  } catch (err) {
    fail(res, err);
  }
});

export default router;
