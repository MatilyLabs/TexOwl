import express from 'express';
import db from '../db/database.js';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import path from 'path';
import { copyTemplate } from '../services/templateService.js';
import { createProjectZip, exportFolderName } from '../services/exportService.js';
import { getOutputPdfPath, cleanBuild, stopCompile } from '../services/compiler.js';
import { scheduleProjectSync } from '../services/syncService.js';
import { projectPath, resolveInProject, hasCustomLocation, registerProjectLocation } from '../config/paths.js';
import { createProjectFolder, discardProjectFolder } from '../services/projectLocation.js';
import { validateProject, validateProjectRecord } from '../middleware/validateProject.js';
import { TEMPLATES, COMPILERS } from '../../../shared/constants.js';
import { ensureProjectHistory, removeProjectHistory } from '../services/historyService.js';
import { isPushing } from '../services/githubPublish.js';
import multer from 'multer';
import { uploadQuarantineDir } from '../config/paths.js';
import { FILE_LIMITS, formatLimit, isIgnoredBuildArtifact, uploadedFileName } from '../security/filePolicy.js';
import { requireLocalAction } from '../middleware/localAction.js';
import { importGithub, importUpload } from '../services/projectImport.js';
import { openTexFile } from '../services/openPath.js';

/**
 * A compile target / main_file must stay inside the project and must not
 * look like a CLI flag (it is passed to latexmk's argv).
 */
export function isSafeTexPath(projectId, file) {
  if (typeof file !== 'string' || !file || file.startsWith('-')) return false;
  return resolveInProject(projectId, file) !== null;
}

const router = express.Router();

// A download name for the project: an ASCII fallback plus the real name
// (RFC 5987), so non-English project names download under their own name.
const attachment = (name, extension) => {
  const base = exportFolderName(name);
  const ascii = base.normalize('NFKD').replace(/[^ -~]/g, '').replace(/[\\"%;]/g, '').trim() || 'project';
  return `attachment; filename="${ascii}${extension}"; filename*=UTF-8''${encodeURIComponent(base + extension).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
};

// GET /api/projects - all non-archived projects
router.get('/', (req, res, next) => {
  try {
    const projects = db.prepare('SELECT * FROM projects WHERE is_archived = 0 ORDER BY updated_at DESC').all();
    res.json({ data: projects });
  } catch (error) {
    next(error);
  }
});

// GET /api/projects/:id - single project
router.get('/:id', validateProject, (req, res) => {
  res.json({ data: req.project });
});

// A folder chosen by the user is outside TexOwl's data directory, so only
// TexOwl's own page may ask for one.
const localWhenLocation = (req, res, next) => (
  req.body?.location ? requireLocalAction(req, res, next) : next()
);

// POST /api/projects - create from template, optionally in a chosen folder
router.post('/', localWhenLocation, async (req, res, next) => {
  const { name, template, compiler, location } = req.body;
  const nameError = projectNameError(name);
  if (nameError) {
    return res.status(400).json({ error: true, message: nameError });
  }

  const id = uuidv4();
  const selectedTemplate = template || 'article';
  const selectedCompiler = compiler || 'pdflatex';

  if (!TEMPLATES.some((t) => t.id === selectedTemplate)) {
    return res.status(400).json({ error: true, message: 'Unknown template' });
  }
  if (!COMPILERS.includes(selectedCompiler)) {
    return res.status(400).json({ error: true, message: 'Unknown compiler' });
  }

  let folder = null;
  try {
    if (location) folder = createProjectFolder(location, name.trim());
  } catch (error) {
    return error.status ? res.status(error.status).json({ error: true, message: error.message }) : next(error);
  }

  try {
    db.prepare('INSERT INTO projects (id, name, compiler, location) VALUES (?, ?, ?, ?)')
      .run(id, name.trim(), selectedCompiler, folder);
    if (folder) registerProjectLocation(id, folder);

    const projDir = projectPath(id);
    fs.mkdirSync(projDir, { recursive: true });

    const copiedFiles = copyTemplate(id, selectedTemplate);

    const insertFile = db.prepare(
      'INSERT INTO files (id, project_id, path, type, size_bytes) VALUES (?, ?, ?, ?, ?)',
    );
    for (const file of copiedFiles) {
      const stats = fs.statSync(path.join(projDir, file.path));
      insertFile.run(uuidv4(), id, file.path, file.type, stats.size);
    }

    // History is part of project creation, not an optional add-on.
    await ensureProjectHistory(id);

    const newProject = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    res.status(201).json({ data: newProject });
  } catch (error) {
    try {
      db.prepare('DELETE FROM files WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      if (folder) discardProjectFolder(id, folder);
      else fs.rmSync(projectPath(id), { recursive: true, force: true });
      await removeProjectHistory(id);
    } catch { /* preserve the original creation error */ }
    next(error);
  }
});

// POST /api/projects/import/upload - new project from a .zip or one .tex file
const importArchive = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadQuarantineDir),
    filename: (_req, _file, callback) => callback(null, uuidv4()),
  }),
  // The archive is streamed to disk and read in pieces, never held whole.
  limits: { fileSize: FILE_LIMITS.maxArchiveBytes, files: 1, fields: 5 },
}).single('file');

const importReply = (res, result) => {
  scheduleProjectSync(result.project.id);
  res.status(201).json({
    data: result.project,
    imported: result.imported,
    skipped: result.skipped,
    otherFiles: result.otherFiles,
    mainFile: result.mainFile,
    compiler: result.compiler,
    source: result.source,
  });
};

const importFailure = (res, next, error) => {
  if (error.status && error.status < 500 || error.status === 502 || error.status === 503 || error.status === 504) {
    return res.status(error.status).json({ error: true, message: error.message, skipped: error.skipped });
  }
  return next(error);
};

router.post('/import/upload', requireLocalAction, (req, res, next) => {
  importArchive(req, res, async (uploadError) => {
    const stored = req.file?.path;
    try {
      if (uploadError) {
        const tooBig = uploadError.code === 'LIMIT_FILE_SIZE';
        return res.status(tooBig ? 413 : 400).json({
          error: true,
          message: tooBig
            ? `The file is larger than ${formatLimit(FILE_LIMITS.maxArchiveBytes)}, the most TexOwl can import in one archive.`
            : `Upload rejected: ${uploadError.message}`,
        });
      }
      if (!req.file) return res.status(400).json({ error: true, message: 'Choose a .zip file to upload.' });
      const result = await importUpload({
        fileName: uploadedFileName(req.file.originalname),
        filePath: stored,
        name: req.body.name,
        compiler: req.body.compiler,
        location: req.body.location,
      });
      return importReply(res, result);
    } catch (error) {
      return importFailure(res, next, error);
    } finally {
      if (stored) fs.rm(stored, { force: true }, () => {});
    }
  });
});

// POST /api/projects/import/github - new project from a GitHub repository
router.post('/import/github', requireLocalAction, async (req, res, next) => {
  try {
    const { url, branch, token, name, compiler, location } = req.body || {};
    importReply(res, await importGithub({ url, branch, token, name, compiler, location }));
  } catch (error) {
    importFailure(res, next, error);
  }
});

// POST /api/projects/open-file - a .tex file opened from the computer
// ("Open with TexOwl"). { path, mode: 'auto' | 'copy' } -> { data: project, file }
router.post('/open-file', requireLocalAction, async (req, res, next) => {
  try {
    const { path: filePath, mode } = req.body || {};
    const result = await openTexFile(filePath, { mode: mode === 'copy' ? 'copy' : 'auto' });
    if (result.opened !== 'existing') scheduleProjectSync(result.project.id);
    res.status(result.opened === 'existing' ? 200 : 201).json({ data: result.project, file: result.file, opened: result.opened });
  } catch (error) {
    if (error.code === 'OPEN_AS_COPY') {
      return res.status(409).json({ error: true, code: error.code, message: error.message, folder: error.folder, reason: error.reason });
    }
    next(error);
  }
});

// PUT /api/projects/:id - update name/description/compiler/main_file
const MAX_PROJECT_NAME = 200;
const MAX_PROJECT_DESCRIPTION = 2000;
const projectNameError = (name) => {
  if (typeof name !== 'string' || !name.trim()) return 'Project name is required';
  if (name.trim().length > MAX_PROJECT_NAME) return `Project name must be at most ${MAX_PROJECT_NAME} characters`;
  // A name is one line: it is shown in lists, titles and file names.
  if (/[\u0000-\u001f\u007f]/.test(name.trim())) return 'Project name cannot contain line breaks or tabs';
  return null;
};

router.put('/:id', validateProject, (req, res, next) => {
  const { description, compiler, main_file } = req.body;
  let { name } = req.body;
  if (description != null && typeof description !== 'string') {
    return res.status(400).json({ error: true, message: 'The description must be text.' });
  }
  if (description != null && description.length > MAX_PROJECT_DESCRIPTION) {
    return res.status(400).json({ error: true, message: `The description must be at most ${MAX_PROJECT_DESCRIPTION} characters.` });
  }
  if (main_file != null && typeof main_file !== 'string') {
    return res.status(400).json({ error: true, message: 'The main document must be a file path.' });
  }
  if (name != null) {
    const nameError = projectNameError(name);
    if (nameError) return res.status(400).json({ error: true, message: nameError });
    name = name.trim();
  }
  if (compiler != null && !COMPILERS.includes(compiler)) {
    return res.status(400).json({ error: true, message: 'Unknown compiler' });
  }
  // The main document must be an existing .tex file (not a folder, not gone).
  const mainFileExists = () => {
    try { return fs.statSync(resolveInProject(req.project.id, main_file)).isFile(); } catch { return false; }
  };
  if (main_file != null && (!isSafeTexPath(req.project.id, main_file)
      || !/\.tex$/i.test(main_file) || !mainFileExists())) {
    return res.status(400).json({ error: true, message: 'The main document must be an existing .tex file in this project.' });
  }
  try {
    db.prepare(`
      UPDATE projects SET
        name = COALESCE(?, name),
        description = COALESCE(?, description),
        compiler = COALESCE(?, compiler),
        main_file = COALESCE(?, main_file),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(name ?? null, description ?? null, compiler ?? null, main_file ?? null, req.project.id);

    scheduleProjectSync(req.project.id); // renames the cloud folder too
    res.json({ data: db.prepare('SELECT * FROM projects WHERE id = ?').get(req.project.id) });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/projects/:id - delete project, its files, and build artifacts.
// A project saved in a folder the user chose is only removed from TexOwl:
// that folder and its files are never deleted.
router.delete('/:id', validateProjectRecord, async (req, res, next) => {
  const { id } = req.project;
  const ownFolder = hasCustomLocation(id);
  try {
    // A push reads the project's history while it talks to GitHub.
    if (isPushing(id)) {
      return res.status(409).json({
        error: true,
        message: 'This project is being pushed to GitHub right now. Delete it when the push has finished.',
      });
    }

    // A compile of this project holds its files open: stop it first.
    stopCompile(id);

    // The folder is set aside in one step before anything else changes: that
    // either works for the whole folder or, while a program still holds a
    // file in it (Windows), fails and leaves the project exactly as it was.
    // Removing the list entry first used to leave the files behind with no
    // way to delete them from TexOwl.
    const folder = projectPath(id);
    const aside = `${folder}.deleting-${Date.now()}`;
    let setAside = false;
    if (!ownFolder && fs.existsSync(folder)) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          fs.renameSync(folder, aside);
          setAside = true;
          break;
        } catch (err) {
          if (attempt >= 11) {
            console.error('[delete project]', err.message);
            return res.status(409).json({
              error: true,
              message: 'The project was not deleted: a program is still using its files. Close it (or wait for the compile to stop) and try again.',
            });
          }
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }

    db.prepare('DELETE FROM files WHERE project_id = ?').run(id);
    db.prepare('DELETE FROM compile_history WHERE project_id = ?').run(id);
    db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    if (ownFolder) registerProjectLocation(id, null);

    // What is left is no longer part of any project; removal is retried
    // briefly and a failure only leaves unused files behind.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        if (setAside) fs.rmSync(aside, { recursive: true, force: true });
        cleanBuild(id);
        break;
      } catch (err) {
        if (attempt === 4) console.error('[delete project] leftovers:', err.message);
        else await new Promise((r) => setTimeout(r, 500));
      }
    }

    await removeProjectHistory(id);

    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

// POST /api/projects/:id/duplicate
router.post('/:id/duplicate', validateProject, async (req, res, next) => {
  const project = req.project;
  const newId = uuidv4();

  try {
    // The copy keeps the description, and its name stays within the limit.
    db.prepare('INSERT INTO projects (id, name, description, compiler, main_file, user_id) VALUES (?, ?, ?, ?, ?, ?)').run(
      newId, `${project.name.slice(0, 193)} (Copy)`, project.description || '', project.compiler, project.main_file, project.user_id,
    );

    // Project files only: a folder opened from disk may also hold a Git
    // repository, node_modules, build files and links.
    const sourceRoot = projectPath(project.id);
    fs.cpSync(sourceRoot, projectPath(newId), {
      recursive: true,
      filter: (source) => {
        if (source === sourceRoot) return true;
        const name = path.basename(source);
        if (name === '.git' || name === 'node_modules' || name.endsWith('.texowl-tmp')) return false;
        try {
          const stat = fs.lstatSync(source);
          if (stat.isSymbolicLink()) return false;
          return stat.isDirectory() || !isIgnoredBuildArtifact(name);
        } catch { return false; }
      },
    });

    const files = db.prepare('SELECT * FROM files WHERE project_id = ?').all(project.id);
    const insertFile = db.prepare('INSERT INTO files (id, project_id, path, type, size_bytes) VALUES (?, ?, ?, ?, ?)');
    for (const f of files) {
      insertFile.run(uuidv4(), newId, f.path, f.type, f.size_bytes);
    }

    // A duplicate starts an independent history rather than sharing refs.
    await ensureProjectHistory(newId);

    res.json({ data: { id: newId }, message: 'Project duplicated successfully' });
  } catch (error) {
    try {
      db.prepare('DELETE FROM files WHERE project_id = ?').run(newId);
      db.prepare('DELETE FROM projects WHERE id = ?').run(newId);
      fs.rmSync(projectPath(newId), { recursive: true, force: true });
      await removeProjectHistory(newId);
    } catch { /* preserve the original duplication error */ }
    next(error);
  }
});

// GET /api/projects/:id/zip - download project source as ZIP, streamed as it
// is built so a large project is never held in memory.
router.get('/:id/zip', validateProject, (req, res, next) => {
  let archive;
  try {
    archive = createProjectZip(req.project.id, req.project.name);
  } catch (error) {
    return next(error);
  }
  let failed = false;
  archive.on('error', (error) => {
    if (failed) return;
    failed = true;
    archive.unpipe(res);
    // Once part of the zip has gone out, the status cannot change: cut the
    // connection so the download fails instead of ending as a broken file.
    if (res.headersSent) {
      console.error('[zip export]', error.message);
      res.destroy();
    } else {
      next(error);
    }
  });
  // The user cancelled the download: stop reading the project.
  res.on('close', () => { if (!res.writableFinished) archive.abort(); });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', attachment(req.project.name, '.zip'));
  archive.pipe(res);
  // Failures arrive through the 'error' listener above.
  archive.finalize().catch(() => {});
});

/**
 * GET /api/projects/:id/pdf - stream the compiled PDF (binary).
 * Inline by default (the in-app viewer fetches this as ArrayBuffer);
 * pass ?download=1 for a save-as download.
 */
router.get('/:id/pdf', validateProject, (req, res) => {
  let target = req.project.main_file || 'main.tex';
  if (req.query.file) {
    if (!isSafeTexPath(req.project.id, String(req.query.file))) {
      return res.status(400).json({ error: true, message: 'Invalid file path' });
    }
    target = String(req.query.file);
  }
  const draft = req.query.draft === '1';
  const scope = typeof req.query.scope === 'string' && req.query.scope ? req.query.scope : null;
  const pdfPath = getOutputPdfPath(req.project.id, target, { draft, scope });
  if (!pdfPath) {
    // The viewer asks with ?optional=1: "no PDF yet" is normal there, not an error.
    if (req.query.optional === '1') return res.status(204).end();
    // "Download compiled PDF" and "Open PDF separately" open this address in
    // a browser tab: answer a person in words, not in JSON.
    if (req.accepts(['json', 'html']) === 'html') {
      return res.status(404).type('html').send('<!doctype html><html lang="en"><head><meta charset="utf-8">'
        + '<meta name="color-scheme" content="light dark"><title>No PDF yet</title></head>'
        + '<body><h1>No PDF yet</h1><p>This project has not been compiled. Compile it in TexOwl, then try again.</p></body></html>');
    }
    return res.status(404).json({ error: true, message: 'PDF not found. Please compile the project first.' });
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'no-store'); // always the latest compile
  if (req.query.download) {
    res.setHeader('Content-Disposition', attachment(req.project.name, '.pdf'));
  }
  fs.createReadStream(pdfPath).pipe(res);
});

export default router;
