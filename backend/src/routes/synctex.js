import express from 'express';
import { validateProject } from '../middleware/validateProject.js';
import { syncEdit, syncView } from '../services/synctex.js';

// Mounted at /api/projects/:id/synctex with mergeParams
const router = express.Router({ mergeParams: true });

/**
 * GET /api/projects/:id/synctex/edit?page=1&x=300&y=100
 * PDF position (points, top-left origin) → source file + line.
 */
router.get('/edit', validateProject, async (req, res, next) => {
  const page = parseInt(req.query.page, 10);
  const x = parseFloat(req.query.x);
  const y = parseFloat(req.query.y);

  if (!page || Number.isNaN(x) || Number.isNaN(y)) {
    return res.status(400).json({ error: true, message: 'page, x, y are required numbers' });
  }

  try {
    const result = await syncEdit(req.project.id, req.project.main_file || 'main.tex', page, x, y);
    res.json({ data: result });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: true, message: err.message });
    next(err);
  }
});

/**
 * GET /api/projects/:id/synctex/view?file=main.tex&line=12
 * Source location → PDF page + position (points, top-left origin).
 */
router.get('/view', validateProject, async (req, res, next) => {
  const { file } = req.query;
  const line = parseInt(req.query.line, 10);
  const column = parseInt(req.query.column || '1', 10);

  if (!file || !line) {
    return res.status(400).json({ error: true, message: 'file and line are required' });
  }

  try {
    const result = await syncView(req.project.id, req.project.main_file || 'main.tex', file, line, column);
    res.json({ data: result });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: true, message: err.message });
    next(err);
  }
});

export default router;
