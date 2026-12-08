import express from 'express';
import db from '../db/database.js';
import { compileProject, discoverCompileScopes, stopCompile } from '../services/compiler.js';
import { validateProject } from '../middleware/validateProject.js';
import { compileLimiter } from '../middleware/rateLimiter.js';
import { isSafeTexPath } from './projects.js';
import { tryProjectCheckpoint } from '../services/historyService.js';
import { findMissingFiles } from '../services/texPackages.js';
import { ensureTexOnPath } from '../services/texToolchain.js';
import { scheduleProjectSync } from '../services/syncService.js';
import { chooseMainFile } from '../services/projectImport.js';
import { projectPath } from '../config/paths.js';

const router = express.Router();

/**
 * POST /api/compile  { projectId, file?, draft?, scope?, clean? }
 *
 * Returns compile metadata only — the PDF itself is streamed separately
 * from GET /api/projects/:id/pdf (binary beats base64-in-JSON by ~33%
 * and avoids blocking the browser main thread on decode).
 */
router.post('/', compileLimiter, validateProject, async (req, res, next) => {
  const project = req.project;
  let file = req.body.file || project.main_file;
  if (!file) {
    // No main document (it was deleted): pick the project's best .tex file,
    // as deleting the main file does, instead of a made-up main.tex.
    file = chooseMainFile(projectPath(project.id));
    if (!file) {
      return res.status(400).json({
        error: true,
        message: 'This project has no main document. Add a .tex file, or choose one in Project settings.',
      });
    }
    db.prepare("UPDATE projects SET main_file = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(file, project.id);
  }
  const draft = req.body.draft === true;
  const clean = req.body.clean === true;
  const scope = typeof req.body.scope === 'string' ? req.body.scope : null;
  if (!isSafeTexPath(project.id, file)) {
    return res.status(400).json({ error: true, message: 'Invalid file path' });
  }
  const started = Date.now();
  ensureTexOnPath(); // picks up a TeX installed since the server started

  try {
    // A history problem must never stop a compile.
    await tryProjectCheckpoint(project.id, {
      trigger: 'compile',
      message: draft ? 'Checkpoint before Draft compile' : 'Checkpoint before compile',
    });
    const result = await compileProject(project.id, file, project.compiler, { draft, scope, clean });
    const durationMs = Date.now() - started;
    if (result.success && !draft && !result.scope) scheduleProjectSync(project.id); // new PDF for the cloud folder

    if (!result.superseded && !result.cancelled) {
      try {
        db.prepare(
          'INSERT INTO compile_history (project_id, status, duration_ms, log_excerpt) VALUES (?, ?, ?, ?)',
        ).run(project.id, result.success ? 'success' : 'error', durationMs, (result.log || '').slice(0, 5000));
      } catch { /* history is best-effort */ }
    }

    res.json({
      data: {
        file,
        success: result.success,
        superseded: result.superseded || false,
        cancelled: result.cancelled || false,
        timedOut: result.timedOut || false,
        draft,
        clean,
        scope: result.scope || null,
        scopeWarnings: result.scopeWarnings || [],
        hasPdf: !!result.pdfFile,
        durationMs,
        parsedLog: result.parsedLog,
        // Package files the compile could not find; the editor offers to install them
        missingFiles: findMissingFiles(result.log || ''),
        log: result.log,
      },
    });
  } catch (error) {
    next(error);
  }
});

/** POST /api/compile/:id/stop: the Stop button. */
router.post('/:id/stop', validateProject, (req, res) => {
  res.json({ data: { stopped: stopCompile(req.project.id) } });
});

/** GET /api/compile/:id/scopes?file=main.tex */
router.get('/:id/scopes', validateProject, (req, res, next) => {
  const file = String(req.query.file || req.project.main_file || 'main.tex');
  if (!isSafeTexPath(req.project.id, file)) {
    return res.status(400).json({ error: true, message: 'Invalid file path' });
  }
  try {
    res.json({ data: discoverCompileScopes(req.project.id, file) });
  } catch (error) {
    next(error);
  }
});

export default router;
