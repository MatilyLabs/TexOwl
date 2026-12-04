import db from '../db/database.js';

/**
 * Middleware to validate that a project exists.
 * Attaches project to req.project if found.
 */
export function validateProject(req, res, next) {
  const projectId = req.params.id || req.body?.projectId;
  if (!projectId) return res.status(400).json({ error: true, message: 'Project ID is required' });

  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  if (!project) return res.status(404).json({ error: true, message: 'Project not found' });

  req.project = project;
  next();
}
