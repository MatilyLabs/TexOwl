import express from 'express';
import db from '../db/database.js';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import {
  blockedByFile, projectPath, resolveInProject, uploadQuarantineDir,
} from '../config/paths.js';
import { validateProject } from '../middleware/validateProject.js';
import {
  ALLOWED_EXTENSIONS,
  BINARY_EXTENSIONS,
  FILE_LIMITS,
  TEXT_EXTENSIONS,
  checkProjectCapacity,
  extensionsMatch,
  isIgnoredBuildArtifact,
  attachmentHeader,
  uploadedFileName,
  validateFileBuffer,
  validateRelativePath,
  validateSavePath,
  textContentProblem,
} from '../security/filePolicy.js';
import { buildProjectCompletionIndex } from '../services/completionIndex.js';
import { flushProjectCheckpoint, scheduleProjectCheckpoint, tryProjectCheckpoint } from '../services/historyService.js';
import {
  checkSaveConflict, contentVersion, recordSave, keepLineEndings, unreadableText, unreadableTextFile,
} from '../services/fileVersions.js';
import { describeWriteError, writeFileAtomic } from '../utils/atomicWrite.js';
import { chooseMainFile } from '../services/projectImport.js';

// Requires { mergeParams: true } because ':id' is mounted in the parent app router
const router = express.Router({ mergeParams: true });

// Every file operation requires a real project — this also rejects
// traversal-crafted ids (e.g. ..%2F..%2F...) before any path is built.
router.use(validateProject);

// Escape SQL LIKE wildcards in a literal path (paired with ESCAPE '!')
const likeEscape = (s) => s.replace(/[!%_]/g, (c) => '!' + c);

// GET /api/projects/:id/files (Recursive Directory Tree)
router.get('/', (req, res) => {
  const projectId = req.params.id;
  const projectRoot = projectPath(projectId);

  if (!fs.existsSync(projectRoot)) {
    return res.status(404).json({ error: true, message: 'Project not found' });
  }

  function walkDir(dir) {
    const items = fs.readdirSync(dir);
    const result = [];
    
    for (const item of items) {
      if (item === '.DS_Store' || item === '.git' || item.endsWith('.texowl-tmp')) continue;
      
      const fullPath = path.join(dir, item);
      // lstat: a link (or a dangling one, such as an editor's lock file) is
      // skipped, never followed out of the project or allowed to fail the tree.
      let stat;
      try { stat = fs.lstatSync(fullPath); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      const relativePath = path.relative(projectRoot, fullPath).replace(/\\/g, '/'); // Normalize for Windows safety
      
      if (stat.isDirectory()) {
         result.push({
           name: item,
           path: relativePath,
           type: 'folder',
           children: walkDir(fullPath)
         });
      } else {
         result.push({
           name: item,
           path: relativePath,
           type: 'file',
           size: stat.size
         });
      }
    }
    
    // Sort directories to top, then alphabetically
    return result.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === 'folder' ? -1 : 1;
    });
  }

  try {
    const tree = walkDir(projectRoot);
    res.json({ data: tree });
  } catch(error) {
    res.status(500).json({ error: true, message: 'Failed to read directory tree' });
  }
});

// GET /api/projects/:id/files/completion-index
// Returns bounded project symbols and safe relative paths, never source text.
router.get('/completion-index', (req, res) => {
  try {
    res.json({ data: buildProjectCompletionIndex(req.params.id) });
  } catch (error) {
    console.error('[completion-index]', error);
    res.status(500).json({ error: true, message: 'Failed to index project completions' });
  }
});

// POST /api/projects/:id/files (Create file or folder)
router.post('/', async (req, res) => {
  const projectId = req.params.id;
  const { path: newPath, isFolder } = req.body;

  const validation = validateRelativePath(newPath, { kind: isFolder ? 'folder' : 'file' });
  if (!validation.ok) return res.status(400).json({ error: true, message: validation.error });

  const absolutePath = resolveInProject(projectId, validation.path);
  if (!absolutePath) return res.status(400).json({ error: true, message: 'Invalid path provided' });
  
  try {
    if (fs.existsSync(absolutePath)) {
      return res.status(400).json({ error: true, message: 'File or folder already exists' });
    }
    if (blockedByFile(projectId, absolutePath)) {
      return res.status(409).json({ error: true, message: FILE_IN_THE_WAY });
    }

    if (!isFolder) {
      const capacityError = checkProjectCapacity(projectId, { additionalFiles: 1 });
      if (capacityError) return res.status(413).json({ error: true, message: capacityError });
    }
    
    if (isFolder) {
      fs.mkdirSync(absolutePath, { recursive: true });
    } else {
      const dir = path.dirname(absolutePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(absolutePath, '');
    }

    await tryProjectCheckpoint(projectId, {
      trigger: isFolder ? 'folder-created' : 'file-created',
      message: `Create ${validation.path}`,
    });
    res.json({ success: true, path: validation.path });
  } catch (err) {
    res.status(500).json({ error: true, message: 'Failed to create item' });
  }
});

const FILE_IN_THE_WAY = 'A file has the name of a folder in this path, so nothing can be put there.';

// GET /api/projects/:id/files/:path(*)
const MIME_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.pdf': 'application/pdf',
  '.otf': 'font/otf', '.ttf': 'font/ttf',
};

router.get('/:path(*)', (req, res) => {
  const projectId = req.params.id;
  const filePath = req.params.path || 'main.tex';

  const absolutePath = resolveInProject(projectId, filePath);
  if (!absolutePath) {
    return res.status(400).json({ error: true, message: 'Invalid path' });
  }

  let stat;
  try { stat = fs.statSync(absolutePath); } catch {
    return res.status(404).json({ error: true, message: 'File not found on disk' });
  }
  if (!stat.isFile()) {
    return res.status(400).json({ error: true, message: 'This is a folder, not a file.' });
  }

  // A read error mid-stream (file deleted or locked) must end this response,
  // never crash the server.
  const stream = () => fs.createReadStream(absolutePath).on('error', (error) => {
    console.error('[file read]', error.message);
    if (!res.headersSent) res.status(500).json({ error: true, message: 'Failed to read file' });
    else res.destroy();
  });

  try {
    const ext = path.extname(filePath).toLowerCase();
    const mimeType = MIME_TYPES[ext];
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.query.download) {
      res.setHeader('Content-Disposition', attachmentHeader(filePath));
      res.setHeader('Content-Type', mimeType || 'application/octet-stream');
      return stream().pipe(res);
    }

    if (mimeType && BINARY_EXTENSIONS.has(ext)) {
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
      stream().pipe(res);
    } else if (TEXT_EXTENSIONS.has(ext)) {
      const bytes = fs.readFileSync(absolutePath);
      const unreadable = unreadableText(bytes);
      if (unreadable) {
        // Read as UTF-8, every accented letter would turn into a replacement
        // character, and the first save would write those over the file.
        return res.status(415).json({ error: true, ...unreadable });
      }
      const content = bytes.toString('utf-8');
      res.json({ data: content, version: contentVersion(content) });
    } else {
      // Legacy or unknown types are never interpreted by the API origin.
      res.setHeader('Content-Disposition', attachmentHeader(filePath));
      res.setHeader('Content-Type', 'application/octet-stream');
      stream().pipe(res);
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: true, message: 'Failed to read file' });
  }
});

// PUT /api/projects/:id/files/:path(*)
router.put('/:path(*)', async (req, res) => {
  const projectId = req.params.id;
  const filePath = req.params.path;
  const {
    baseVersion, clientId, force, overVersion,
  } = req.body;
  let { content } = req.body;

  const validation = validateSavePath(projectId, filePath);
  if (!validation.ok || !TEXT_EXTENSIONS.has(validation.extension)) {
    return res.status(400).json({ error: true, message: validation.error || 'Only editable text files can be saved.' });
  }
  const contentProblem = textContentProblem(content);
  if (contentProblem) return res.status(contentProblem.status).json({ error: true, message: contentProblem.message });

  const absolutePath = resolveInProject(projectId, validation.path);
  if (!absolutePath) return res.status(400).json({ error: true, message: 'Invalid path' });

  try {
    // What stands in the way is said before anything is read from it.
    let inTheWay = null;
    try { if (!fs.statSync(absolutePath).isFile()) inTheWay = 'A folder has this name, so the file cannot be saved.'; } catch { /* a new file */ }
    if (!inTheWay && blockedByFile(projectId, absolutePath)) inTheWay = FILE_IN_THE_WAY;
    if (inTheWay) return res.status(400).json({ error: true, message: inTheWay });

    const unreadable = unreadableTextFile(absolutePath);
    if (unreadable) return res.status(415).json({ error: true, ...unreadable });
    content = keepLineEndings(absolutePath, content);
    const conflict = checkSaveConflict(absolutePath, {
      content, baseVersion, clientId, force, overVersion,
    });
    if (conflict) {
      return res.status(409).json({
        error: true, conflict: conflict.reason, version: conflict.version, message: conflict.message,
      });
    }
    if (force && fs.existsSync(absolutePath) && fs.readFileSync(absolutePath, 'utf8') !== content) {
      // "Keep my version" replaces text written elsewhere: keep that text in History first.
      try {
        await flushProjectCheckpoint(projectId, {
          trigger: 'pre-overwrite',
          message: `Before replacing ${validation.path} with the version from another window`,
        });
      } catch (checkpointError) {
        console.error('[history] pre-overwrite checkpoint failed:', checkpointError.message);
      }
    }
    const exists = fs.existsSync(absolutePath);
    const oldSize = exists ? fs.statSync(absolutePath).size : 0;
    const contentBytes = Buffer.byteLength(content, 'utf8');
    const capacityError = checkProjectCapacity(projectId, {
      additionalFiles: exists ? 0 : 1,
      additionalBytes: contentBytes,
      replacedBytes: oldSize,
    });
    if (capacityError) return res.status(413).json({ error: true, message: capacityError });

    if (!exists) {
      const dir = path.dirname(absolutePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }

    writeFileAtomic(absolutePath, content);
    const version = recordSave(absolutePath, { clientId, content });
    scheduleProjectCheckpoint(projectId, { trigger: 'autosave', message: `Edit ${validation.path}` });

    // Update the SQLite file metadata (ignoring errors for brevity if the row doesn't exist yet)
    try {
      const updateFile = db.prepare('UPDATE files SET size_bytes = ?, updated_at = CURRENT_TIMESTAMP WHERE project_id = ? AND path = ?');
      updateFile.run(contentBytes, projectId, validation.path);
    } catch(e) {}

    res.json({ success: true, version });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: true, message: describeWriteError(error) });
  }
});

/**
 * True when `target` is `folder` or lies inside it on disk, however the
 * names are capitalised. `target` need not exist yet: its nearest existing
 * parent decides.
 */
// Windows and macOS do not tell "Main.tex" from "main.tex".
const CASELESS_NAMES = process.platform !== 'linux';
const foldCase = (name) => (CASELESS_NAMES ? String(name).toLowerCase() : String(name));
const samePath = (a, b) => foldCase(a) === foldCase(b);
const isInside = (file, folder) => foldCase(file).startsWith(`${foldCase(folder)}/`);

function isInsideFolder(folder, target) {
  try {
    const real = fs.realpathSync.native(folder);
    let probe = target;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) return false;
      probe = parent;
    }
    const realProbe = fs.realpathSync.native(probe);
    return realProbe === real || realProbe.startsWith(real + path.sep);
  } catch {
    return false;
  }
}

// PATCH /api/projects/:id/files/:path(*)/move - Move/rename a file
router.patch('/:path(*)/move', async (req, res) => {
  const projectId = req.params.id;
  const oldRelPath = req.params.path;
  const { newPath } = req.body;

  const oldAbsPath = resolveInProject(projectId, oldRelPath);
  if (!oldAbsPath || !newPath) return res.status(400).json({ error: true, message: 'Invalid path' });

  try {
    if (!fs.existsSync(oldAbsPath)) {
      return res.status(404).json({ error: true, message: 'File not found' });
    }
    const wasDir = fs.statSync(oldAbsPath).isDirectory();
    const validation = validateRelativePath(newPath, {
      kind: wasDir ? 'folder' : 'file',
      requireAllowedExtension: wasDir,
    });
    if (!validation.ok) return res.status(400).json({ error: true, message: validation.error });
    if (!wasDir && !extensionsMatch(oldRelPath, validation.path)) {
      return res.status(400).json({ error: true, message: 'File extensions cannot be changed during rename.' });
    }
    if (!wasDir && !ALLOWED_EXTENSIONS.has(validation.extension)) {
      return res.status(400).json({ error: true, message: 'This file type cannot be renamed or moved.' });
    }
    if (wasDir && (validation.path === oldRelPath || validation.path.startsWith(`${oldRelPath}/`))) {
      return res.status(400).json({ error: true, message: 'A folder cannot be moved inside itself.' });
    }

    const newAbsPath = resolveInProject(projectId, validation.path);
    if (!newAbsPath) return res.status(400).json({ error: true, message: 'Invalid path' });
    if (blockedByFile(projectId, newAbsPath)) {
      return res.status(409).json({ error: true, message: FILE_IN_THE_WAY });
    }
    // The same check on disk: Windows and macOS treat "Chapters" and
    // "chapters" as one folder, so "Chapters" -> "chapters/old" is also a
    // move into itself.
    if (wasDir && isInsideFolder(oldAbsPath, path.dirname(newAbsPath))) {
      return res.status(400).json({ error: true, message: 'A folder cannot be moved inside itself.' });
    }
    // A case-only rename (Chapter1.tex -> chapter1.tex): on Windows and macOS
    // both names are the same file, which therefore "already exists".
    const caseOnly = newAbsPath !== oldAbsPath && newAbsPath.toLowerCase() === oldAbsPath.toLowerCase();
    const sameFile = () => {
      try { return fs.realpathSync.native(oldAbsPath) === fs.realpathSync.native(newAbsPath); } catch { return false; }
    };
    const destinationTaken = () => fs.existsSync(newAbsPath) && !(caseOnly && sameFile());
    if (destinationTaken()) {
      return res.status(409).json({ error: true, message: 'Destination already exists' });
    }
    await tryProjectCheckpoint(projectId, {
      trigger: 'pre-rename',
      message: `Checkpoint before renaming ${oldRelPath}`,
    });
    // Checked again after the wait: another window may have used the name in
    // the meantime. From here to the rename nothing yields, so no other
    // request can slip in and be overwritten.
    if (!fs.existsSync(oldAbsPath)) {
      return res.status(404).json({ error: true, message: 'File not found' });
    }
    if (destinationTaken()) {
      return res.status(409).json({ error: true, message: 'Destination already exists' });
    }
    const newDir = path.dirname(newAbsPath);
    if (!fs.existsSync(newDir)) fs.mkdirSync(newDir, { recursive: true });

    if (caseOnly) {
      // Through a temporary name, so the file system records the new case.
      const temporary = `${oldAbsPath}.texowl-rename-${process.pid}`;
      fs.renameSync(oldAbsPath, temporary);
      fs.renameSync(temporary, newAbsPath);
    } else {
      fs.renameSync(oldAbsPath, newAbsPath);
    }

    // Update DB paths (for a folder, rewrite every child row's prefix)
    try {
      db.prepare('UPDATE files SET path = ?, updated_at = CURRENT_TIMESTAMP WHERE project_id = ? AND path = ?')
        .run(validation.path, projectId, oldRelPath);
      if (wasDir) {
        const children = db.prepare(
          "SELECT id, path FROM files WHERE project_id = ? AND path LIKE ? ESCAPE '!'",
        ).all(projectId, likeEscape(oldRelPath) + '/%');
        const upd = db.prepare('UPDATE files SET path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
        for (const c of children) {
          upd.run(validation.path + c.path.slice(oldRelPath.length), c.id);
        }
      }
    } catch (dbErr) { console.error(dbErr); }

    // The main document follows a rename or move, so compiling keeps working
    // whichever client did the rename.
    const mainFile = db.prepare('SELECT main_file FROM projects WHERE id = ?').get(projectId)?.main_file;
    if (mainFile) {
      let movedMain = null;
      if (!wasDir && samePath(mainFile, oldRelPath)) movedMain = validation.path;
      if (wasDir && isInside(mainFile, oldRelPath)) movedMain = validation.path + mainFile.slice(oldRelPath.length);
      if (movedMain) {
        db.prepare('UPDATE projects SET main_file = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(movedMain, projectId);
      }
    }

    await tryProjectCheckpoint(projectId, {
      trigger: 'renamed',
      message: `Rename ${oldRelPath} to ${validation.path}`,
      forget: caseOnly ? [oldRelPath] : undefined,
    });

    res.json({ success: true, oldPath: oldRelPath, newPath: validation.path });
  } catch (err) {
    if (['ENOTDIR', 'EEXIST'].includes(err.code)) {
      return res.status(409).json({ error: true, message: 'A file with that name is in the way.' });
    }
    console.error(err);
    res.status(500).json({ error: true, message: 'Failed to move file' });
  }
});

const upload = multer({
  preservePath: true,
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadQuarantineDir),
    filename: (_req, _file, callback) => callback(null, uuidv4()),
  }),
  limits: {
    fileSize: FILE_LIMITS.maxBinaryBytes,
    files: FILE_LIMITS.maxUploadFiles,
    fields: 2,
    fieldSize: 1024,
    parts: FILE_LIMITS.maxUploadFiles + 2,
  },
});

const uploadFields = upload.fields([
  { name: 'files', maxCount: FILE_LIMITS.maxUploadFiles },
  { name: 'file', maxCount: 1 },
]);

const cleanupQuarantine = (files) => {
  for (const file of files) {
    if (file.path && fs.existsSync(file.path)) {
      try { fs.unlinkSync(file.path); } catch (error) { console.error('Quarantine cleanup failed:', error); }
    }
  }
};

// POST /api/projects/:id/files/upload — accepts MANY files at once
// (field "files"; the legacy single "file" field still works).
router.post('/upload', (req, res) => {
  uploadFields(req, res, async (uploadError) => {
    const incoming = [...(req.files?.files || []), ...(req.files?.file || [])];
    const finish = (status, payload) => {
      cleanupQuarantine(incoming);
      return res.status(status).json(payload);
    };

    if (uploadError) {
      const message = uploadError instanceof multer.MulterError
        ? `Upload rejected: ${uploadError.message}`
        : 'Upload could not be processed.';
      return finish(uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400, { error: true, message });
    }
    if (incoming.length === 0) return finish(400, { error: true, message: 'No file uploaded' });
    for (const file of incoming) file.originalname = uploadedFileName(file.originalname);

    const projectId = req.params.id;
    const rawTargetPath = req.body.path || '';
    let targetPath = '';
    if (rawTargetPath) {
      const targetValidation = validateRelativePath(rawTargetPath.replace(/\\/g, '/'), { kind: 'folder' });
      if (!targetValidation.ok) return finish(400, { error: true, message: targetValidation.error });
      targetPath = targetValidation.path;
    }

    const candidates = [];
    const rejected = [];
    const ignored = [];
    const requestPaths = new Set();

    for (const file of incoming) {
      const relName = file.originalname.replace(/\\/g, '/');
      const requestedPath = targetPath ? `${targetPath}/${relName}` : relName;
      const validation = validateRelativePath(requestedPath, { kind: 'file', requireAllowedExtension: false });
      if (!validation.ok) {
        rejected.push({ name: file.originalname, reason: validation.error });
        continue;
      }
      if (isIgnoredBuildArtifact(validation.path)) {
        ignored.push({ name: validation.path, reason: 'generated LaTeX build artifact' });
        continue;
      }
      if (!ALLOWED_EXTENSIONS.has(validation.extension)) {
        rejected.push({ name: file.originalname, reason: 'unsupported file type' });
        continue;
      }
      if (requestPaths.has(validation.path)) {
        rejected.push({ name: file.originalname, reason: 'duplicate path in this upload' });
        continue;
      }

      const absolutePath = resolveInProject(projectId, validation.path);
      if (!absolutePath) {
        rejected.push({ name: file.originalname, reason: 'invalid path' });
        continue;
      }
      if (fs.existsSync(absolutePath)) {
        rejected.push({ name: file.originalname, reason: 'a file with this name already exists' });
        continue;
      }

      let buffer;
      try {
        buffer = fs.readFileSync(file.path);
      } catch {
        rejected.push({ name: file.originalname, reason: 'quarantine read failed' });
        continue;
      }
      const contentError = validateFileBuffer(buffer, validation.extension);
      if (contentError) {
        rejected.push({ name: file.originalname, reason: contentError });
        continue;
      }

      requestPaths.add(validation.path);
      candidates.push({ file, absolutePath, relativePath: validation.path });
    }

    if (candidates.length === 0) {
      if (rejected.length === 0 && ignored.length > 0) {
        return finish(200, { success: true, saved: [], rejected, ignored });
      }
      return finish(400, {
        error: true,
        message: `Nothing uploaded. ${rejected.map((item) => `${item.name}: ${item.reason}`).join('; ')}`,
        rejected,
        ignored,
      });
    }

    const capacityError = checkProjectCapacity(projectId, {
      additionalFiles: candidates.length,
      additionalBytes: candidates.reduce((total, candidate) => total + candidate.file.size, 0),
    });
    if (capacityError) return finish(413, { error: true, message: capacityError, rejected, ignored });

    // Uploads never replace a file (COPYFILE_EXCL below), so a history
    // problem need not stop them.
    await tryProjectCheckpoint(projectId, {
      trigger: 'pre-upload',
      message: 'Checkpoint before uploading files',
    });

    const saved = [];
    for (const candidate of candidates) {
      try {
        fs.mkdirSync(path.dirname(candidate.absolutePath), { recursive: true });
        fs.copyFileSync(candidate.file.path, candidate.absolutePath, fs.constants.COPYFILE_EXCL);
        try {
          db.prepare('INSERT INTO files (id, project_id, path, type, size_bytes) VALUES (?, ?, ?, ?, ?)')
            .run(uuidv4(), projectId, candidate.relativePath, 'file', candidate.file.size);
        } catch (dbError) {
          console.error('DB Error on upload:', dbError);
        }
        saved.push(candidate.relativePath);
      } catch (error) {
        console.error(error);
        rejected.push({ name: candidate.file.originalname, reason: 'safe promotion failed' });
      }
    }

    if (saved.length === 0) {
      return finish(400, { error: true, message: 'Nothing uploaded.', rejected, ignored });
    }
    await tryProjectCheckpoint(projectId, {
      trigger: 'uploaded',
      message: `Upload ${saved.length} file${saved.length === 1 ? '' : 's'}`,
    });
    return finish(200, { success: true, saved, rejected, ignored });
  });
});

// DELETE /api/projects/:id/files/:path(*) - delete a file or folder
router.delete('/:path(*)', async (req, res) => {
  const projectId = req.params.id;
  const filePath = req.params.path;

  // Git data, and every other path no request may name, is refused by
  // resolveInProject, however it is spelled.
  const absolutePath = resolveInProject(projectId, filePath);
  if (!absolutePath || absolutePath === projectPath(projectId)) {
    return res.status(400).json({ error: true, message: 'Invalid path' });
  }

  try {
    if (!fs.existsSync(absolutePath)) {
      return res.status(404).json({ error: true, message: 'File not found' });
    }

    // Deleting is the one action that needs its safety checkpoint: without it
    // the file could not be restored, so a history failure stops the delete.
    try {
      await flushProjectCheckpoint(projectId, {
        trigger: 'pre-delete',
        message: `Checkpoint before deleting ${filePath}`,
      });
    } catch (error) {
      console.error('[history pre-delete]', error.message);
      return res.status(503).json({
        error: true,
        message: 'Nothing was deleted: TexOwl could not save the safety copy in Project history first. Try again in a moment.',
      });
    }

    const isDir = fs.statSync(absolutePath).isDirectory();
    fs.rmSync(absolutePath, { recursive: isDir, force: true });

    // Clean DB metadata (the file row, or every row under the folder)
    try {
      if (isDir) {
        db.prepare("DELETE FROM files WHERE project_id = ? AND (path = ? OR path LIKE ? ESCAPE '!')")
          .run(projectId, filePath, likeEscape(filePath) + '/%');
      } else {
        db.prepare('DELETE FROM files WHERE project_id = ? AND path = ?').run(projectId, filePath);
      }
    } catch (dbErr) { console.error(dbErr); }

    // The main document was deleted (or the folder holding it): choose the
    // most likely remaining one, as an import does, so compiling still works.
    const mainFile = db.prepare('SELECT main_file FROM projects WHERE id = ?').get(projectId)?.main_file;
    let newMainFile;
    if (mainFile && (samePath(mainFile, filePath) || (isDir && isInside(mainFile, filePath)))) {
      newMainFile = chooseMainFile(projectPath(projectId));
      db.prepare('UPDATE projects SET main_file = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(newMainFile, projectId);
    }

    await tryProjectCheckpoint(projectId, {
      trigger: 'deleted',
      message: `Delete ${filePath}`,
    });

    if (newMainFile !== undefined) return res.json({ success: true, mainFile: newMainFile });
    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: true, message: 'Failed to delete item' });
  }
});

export default router;
