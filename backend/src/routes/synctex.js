import express from 'express';
import { validateProject } from '../middleware/validateProject.js';
import { syncEdit, syncView } from '../services/synctex.js';

// Mounted at /api/projects/:id/synctex with mergeParams
const router = express.Router({ mergeParams: true });

// How the viewer shows a page that it shows turned (a landscape page):
// rotation=90|180|270 (clockwise) with pw and ph, the page's width and
// height in points before it is turned. Positions are then places in that
// picture. Left out for pages shown as they are.
function shownPage(query) {
  const rotation = Number(query.rotation);
  const width = Number(query.pw);
  const height = Number(query.ph);
  if (![90, 180, 270].includes(rotation)) return null;
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  return { rotation, width, height };
}

// Query values are read strictly: "12abc", "abc" or a repeated value is a
// mistake to answer, not something to pass on to the synctex tool.
const WHOLE = /^\d{1,9}$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const wholeNumber = (value) => (typeof value === 'string' && WHOLE.test(value) ? Number(value) : NaN);
const decimalNumber = (value) => {
  const number = typeof value === 'string' && DECIMAL.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : NaN;
};
const badRequest = (res, message) => res.status(400).json({ error: true, message });

/**
 * GET /api/projects/:id/synctex/edit?page=1&x=300&y=100[&rotation=90&pw=612&ph=792]
 * PDF position (points, top-left origin) → source file + line.
 */
router.get('/edit', validateProject, async (req, res, next) => {
  const page = wholeNumber(req.query.page);
  const x = decimalNumber(req.query.x);
  const y = decimalNumber(req.query.y);

  if (!(page >= 1) || Number.isNaN(x) || Number.isNaN(y)) {
    return badRequest(res, 'page, x, y are required numbers');
  }

  try {
    const result = await syncEdit(req.project.id, req.project.main_file || 'main.tex', page, x, y, shownPage(req.query));
    res.json({ data: result });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: true, message: err.message });
    next(err);
  }
});

/**
 * GET /api/projects/:id/synctex/view?file=main.tex&line=12[&column=1][&rotation=90&pw=612&ph=792]
 * Source location → PDF page + position (points, top-left origin).
 */
router.get('/view', validateProject, async (req, res, next) => {
  const { file } = req.query;
  if (!file || req.query.line === undefined || req.query.line === '') {
    return badRequest(res, 'file and line are required');
  }
  if (typeof file !== 'string') return badRequest(res, 'file must be one file path');
  const line = wholeNumber(req.query.line);
  if (!(line >= 1)) return badRequest(res, 'line must be a whole number, 1 or more');
  // Left out or empty: the start of the line. 0 tells SyncTeX the same.
  const column = req.query.column === undefined || req.query.column === '' ? 1 : wholeNumber(req.query.column);
  if (Number.isNaN(column)) return badRequest(res, 'column must be a whole number');

  try {
    const result = await syncView(req.project.id, req.project.main_file || 'main.tex', file, line, column, shownPage(req.query));
    res.json({ data: result });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: true, message: err.message });
    next(err);
  }
});

export default router;
