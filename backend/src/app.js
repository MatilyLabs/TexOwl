import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import db from './db/database.js';
import { historyEvents } from './services/historyService.js';

import projectsRouter from './routes/projects.js';
import filesRouter from './routes/files.js';
import compileRouter from './routes/compile.js';
import templatesRouter from './routes/templates.js';
import synctexRouter from './routes/synctex.js';
import historyRouter from './routes/history.js';
import texRouter from './routes/tex.js';
import syncRouter from './routes/sync.js';
import githubRouter from './routes/github.js';
import githubPublishRouter from './routes/githubPublish.js';
import { startSyncService } from './services/syncService.js';
import { errorHandler } from './middleware/errorHandler.js';
import { guardWrites, requireLocalHost } from './middleware/localAction.js';
import { runDoctor } from './services/doctor.js';
import { ensureTexOnPath } from './services/texToolchain.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

// A TeX installed while no terminal was restarted is not on PATH yet
ensureTexOnPath();

const app = express();

// Middleware
// First of all: only requests addressed to this computer (DNS rebinding).
app.use(requireLocalHost);
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));
// Only local browser origins may call the API cross-origin (the Vite dev
// server). A wildcard here would let any web page drive the local service.
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
      return cb(null, true);
    }
    cb(null, false);
  },
}));
if (process.env.NODE_ENV !== 'production') app.use(morgan('dev'));
// Text files may be 2 MB; escaping in JSON (backslashes, newlines) makes the
// request body larger than the file, so the body limit has room to spare.
app.use(express.json({ limit: '3mb' }));
app.use(express.urlencoded({ extended: true }));

// Every request that changes something must come from TexOwl's own page
// (X-TexOwl header, local Origin). Otherwise any web site could create,
// edit or delete projects with a plain form post while TexOwl is running.
app.use('/api', guardWrites);

// Routes
app.use('/api/projects', projectsRouter);
app.use('/api/projects/:id/files', filesRouter);
app.use('/api/projects/:id/synctex', synctexRouter);
app.use('/api/projects/:id/history', historyRouter);
app.use('/api/projects/:id/github', githubPublishRouter);
app.use('/api/compile', compileRouter);
app.use('/api/templates', templatesRouter);
app.use('/api/tex', texRouter);
app.use('/api/sync', syncRouter);
app.use('/api/github', githubRouter);

// Mirror projects into the cloud sync folder after changes
if (process.env.NODE_ENV !== 'test' || process.env.TEXOWL_SYNC_IN_TESTS === '1') startSyncService();

// A project's "last modified" follows its content: every edit, upload, rename,
// delete, restore or import passes through the history service.
const touchProject = db.prepare('UPDATE projects SET updated_at = CURRENT_TIMESTAMP WHERE id = ?');
const touch = (projectId) => { try { touchProject.run(projectId); } catch { /* project just deleted */ } };
historyEvents.on('changed', touch);
historyEvents.on('checkpoint', touch);

// Environment doctor — the UI uses this to explain toolchain problems
app.get('/api/doctor', async (req, res, next) => {
  try {
    res.json({ data: await runDoctor() });
  } catch (err) {
    next(err);
  }
});

// Healthcheck
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'TexOwl backend is running' });
});

// An unknown API address is "not found" in JSON. Without this the
// catch-all below answers it with the app's page and status 200, which the
// editor then takes for data.
app.use('/api', (req, res) => {
  res.status(404).json({ error: true, message: 'Not found' });
});

// Serve built frontend when present (production / packaged mode)
const frontendDist = path.join(__dirname, '../../frontend/dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

// Global error handler (must be last)
app.use(errorHandler);

export default app;
