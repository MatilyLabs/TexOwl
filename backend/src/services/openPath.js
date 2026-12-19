/**
 * Opening a LaTeX file from the computer ("Open with TexOwl", double-click):
 * a document (.tex, .ltx), or a bibliography, style or class file (.bib,
 * .sty, .cls), which opens in the project of the document beside it.
 *
 * 1. The file is already part of a TexOwl project: open that project.
 * 2. Otherwise its folder becomes a project, edited in place (like the
 *    projects saved in "A folder I choose"). The folder is never moved,
 *    copied or deleted; TexOwl's history and build files stay in its data
 *    directory.
 * 3. A folder that is not a project folder (the home folder, Desktop,
 *    Downloads, a drive root...) or that is too big is not taken over:
 *    the caller is told so and may copy just the file into a new project.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import db from '../db/database.js';
import {
  dataDir, projectsDir, customProjectFolders, registerProjectLocation, isSafeProjectId,
} from '../config/paths.js';
import { FILE_LIMITS, isIgnoredBuildArtifact } from '../security/filePolicy.js';
import { getFileType } from '../utils/fileHelpers.js';
import { detectCloudFolders } from './cloudFolders.js';
import { detectMainFile, detectCompiler, importUpload } from './projectImport.js';
import { ensureProjectHistory, removeProjectHistory } from './historyService.js';

export const OPENABLE = /\.(tex|ltx)$/i;
// Other LaTeX files that open in their folder's project, not as a document.
const OPENABLE_OTHER = /\.(bib|sty|cls)$/i;
const MAX_SCANNED_TEX = 200;
const MAX_TEX_BYTES = 1024 * 1024;

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const caseFold = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
const inside = (child, parent) => {
  const rel = path.relative(caseFold(parent), caseFold(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const toPosix = (p) => p.split(path.sep).join('/');

/** Check the path the desktop shell handed over. Returns the absolute file path. */
function validateFile(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw || !path.isAbsolute(raw)) throw fail(400, 'Open a file by its full path.');
  const file = path.resolve(raw);
  if (!OPENABLE.test(file) && !OPENABLE_OTHER.test(file)) throw fail(400, 'TexOwl opens LaTeX files (.tex, .bib, .sty, .cls).');
  let stat;
  try { stat = fs.statSync(file); } catch { throw fail(404, `${file} does not exist.`); }
  if (!stat.isFile()) throw fail(400, `${file} is not a file.`);
  if (stat.size > FILE_LIMITS.maxProjectBytes) throw fail(413, 'That file is too large to open.');
  return file;
}

/** The project that already contains this file, if any. */
function findOwningProject(file) {
  for (const [id, folder] of customProjectFolders()) {
    if (inside(file, folder)) return { id, root: folder };
  }
  if (inside(file, projectsDir)) {
    const id = path.relative(projectsDir, file).split(path.sep)[0];
    if (isSafeProjectId(id) && db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id)) {
      return { id, root: path.join(projectsDir, id) };
    }
  }
  return null;
}

/** Folders that hold everything else, not one document: never taken over. */
function generalFolders() {
  const home = os.homedir();
  const list = [home, dataDir];
  for (const name of ['Desktop', 'Documents', 'Downloads', 'OneDrive', 'Dropbox', 'Google Drive', 'iCloud Drive', 'Pictures', 'Music', 'Videos', 'Movies']) {
    list.push(path.join(home, name));
  }
  try { for (const cloud of detectCloudFolders()) list.push(cloud.path); } catch { /* none */ }
  for (const env of ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'TEMP', 'TMP']) {
    if (process.env[env]) list.push(process.env[env]);
  }
  list.push(os.tmpdir());
  return list.map((p) => path.resolve(p));
}

/**
 * Why this folder cannot be opened in place, or null if it can.
 * Also returns the folder's files when it fits within the project limits.
 */
function inspectFolder(folder) {
  if (path.parse(folder).root === folder) return { reason: 'root' };
  if (generalFolders().some((g) => caseFold(g) === caseFold(folder))) return { reason: 'general' };
  if (inside(folder, dataDir)) return { reason: 'general' };
  // A folder holding other TexOwl projects is not one project itself.
  if (customProjectFolders().some(([, f]) => inside(f, folder))) return { reason: 'contains-projects' };

  const files = [];
  let bytes = 0;
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(folder, rel), { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === '.DS_Store' || entry.isSymbolicLink()) continue;
      const childRel = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') return { reason: 'too-big' };
        stack.push(childRel);
      } else if (entry.isFile()) {
        if (isIgnoredBuildArtifact(entry.name)) continue;
        let size = 0;
        try { size = fs.statSync(path.join(folder, childRel)).size; } catch { continue; }
        bytes += size;
        files.push({ path: toPosix(childRel), size });
        if (files.length > FILE_LIMITS.maxProjectFiles || bytes > FILE_LIMITS.maxProjectBytes) return { reason: 'too-big' };
      }
    }
  }
  return { reason: null, files };
}

const REASONS = {
  root: 'it is the top of a drive',
  general: 'it holds more than one document',
  'contains-projects': 'it contains other TexOwl projects',
  'too-big': `it has more than ${FILE_LIMITS.maxProjectFiles} files or ${Math.round(FILE_LIMITS.maxProjectBytes / 1024 / 1024)} MB`,
};

const readTex = (folder, rel) => {
  try {
    const abs = path.join(folder, rel);
    if (fs.statSync(abs).size > MAX_TEX_BYTES) return null;
    return fs.readFileSync(abs);
  } catch { return null; }
};

/**
 * The document to compile: the opened file if it is a whole document, else
 * its "% !TEX root = ..." target, else the folder's main document.
 * Returns { main, texFiles } (texFiles: [{path, buffer}] for compiler detection).
 */
function chooseMainFile(folder, openedRel, files) {
  const texFiles = files.filter((f) => OPENABLE.test(f.path)).slice(0, MAX_SCANNED_TEX)
    .map((f) => ({ path: f.path, buffer: readTex(folder, f.path) }))
    .filter((f) => f.buffer);
  const opened = texFiles.find((f) => f.path === openedRel);
  const text = opened ? opened.buffer.toString('utf8') : '';
  if (/\\documentclass/.test(text) && /\\begin\s*\{document\}/.test(text)) return { main: openedRel, texFiles };

  const magic = text.match(/^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im);
  if (magic) {
    const target = path.resolve(path.dirname(path.join(folder, openedRel)), magic[1]);
    if (inside(target, folder) && OPENABLE.test(target) && fs.existsSync(target)) {
      return { main: toPosix(path.relative(folder, target)), texFiles };
    }
  }
  // A .bib, .sty or .cls file is never the document to compile.
  return { main: detectMainFile(texFiles) || (OPENABLE.test(openedRel) ? openedRel : null), texFiles };
}

const isDocumentText = (text) => /\\documentclass/.test(text) && /\\begin\s*\{document\}/.test(text);

/**
 * The folder that holds the whole document: the main document's folder when
 * the opened file is a chapter ("% !TEX root = ../main.tex", or a document
 * found one or two folders up), otherwise the file's own folder.
 */
function projectFolderFor(file) {
  const own = path.dirname(file);
  let text = '';
  try { text = fs.readFileSync(file).subarray(0, MAX_TEX_BYTES).toString('utf8'); } catch { return own; }
  if (isDocumentText(text)) return own;

  const magic = text.match(/^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im);
  if (magic) {
    const target = path.resolve(own, magic[1]);
    const root = path.dirname(target);
    if (OPENABLE.test(target) && fs.existsSync(target) && inside(file, root)) return root;
  }

  const general = generalFolders().map(caseFold);
  let dir = own;
  for (let up = 0; up < 2; up += 1) {
    const parent = path.dirname(dir);
    if (parent === dir || path.parse(parent).root === parent || general.includes(caseFold(parent))) break;
    let entries = [];
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); } catch { break; }
    const hasDocument = entries.some((e) => e.isFile() && OPENABLE.test(e.name)
      && isDocumentText(readTex(parent, e.name)?.toString('utf8') || ''));
    if (hasDocument) return parent;
    dir = parent;
  }
  return own;
}

/** Make the file's folder a project, edited in place. */
async function adoptFolder(folder, file, files) {
  const openedRel = toPosix(path.relative(folder, file));
  const { main: mainFile, texFiles } = chooseMainFile(folder, openedRel, files);
  const compiler = detectCompiler(texFiles, mainFile);
  const name = path.basename(folder).slice(0, 200) || 'LaTeX project';

  const id = uuidv4();
  try {
    db.prepare('INSERT INTO projects (id, name, description, main_file, compiler, location) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, `Opened from ${folder}`, mainFile, compiler, folder);
    registerProjectLocation(id, folder);
    const insertFile = db.prepare('INSERT INTO files (id, project_id, path, type, size_bytes) VALUES (?, ?, ?, ?, ?)');
    db.transaction(() => {
      for (const f of files) insertFile.run(uuidv4(), id, f.path, getFileType(path.basename(f.path)), f.size);
    })();
    await ensureProjectHistory(id);
  } catch (error) {
    // Undo TexOwl's records only: the user's folder is left exactly as it was.
    try {
      db.prepare('DELETE FROM files WHERE project_id = ?').run(id);
      db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      registerProjectLocation(id, null);
      await removeProjectHistory(id);
    } catch { /* keep the original error */ }
    throw error;
  }
  return { project: db.prepare('SELECT * FROM projects WHERE id = ?').get(id), file: openedRel, opened: 'folder' };
}

/**
 * Open a .tex file. mode "auto" opens or adopts its folder; mode "copy"
 * copies just this file into a new project in TexOwl's projects folder.
 * Throws 409 { code: 'OPEN_AS_COPY', folder, reason } when the folder
 * should not be taken over.
 */
export async function openTexFile(input, { mode = 'auto' } = {}) {
  const file = validateFile(input);

  const owner = findOwningProject(file);
  if (owner) {
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(owner.id);
    if (project) return { project, file: toPosix(path.relative(owner.root, file)), opened: 'existing' };
  }

  if (mode === 'copy') {
    if (!OPENABLE.test(file)) throw fail(400, 'Only a .tex document can be copied into a new project.');
    const result = await importUpload({ fileName: path.basename(file), filePath: file });
    return { project: result.project, file: result.mainFile, opened: 'copy' };
  }

  const folder = projectFolderFor(file);
  const { reason, files } = inspectFolder(folder);
  if (reason && !OPENABLE.test(file)) {
    // Only a document can be copied into a project of its own.
    throw fail(409, `TexOwl opens ${path.basename(file)} in the project of the document beside it, but will not open ${folder} as a project because ${REASONS[reason]}. Open the document's .tex file instead, or keep the document in a folder of its own.`);
  }
  if (reason) {
    throw fail(409, `TexOwl will not open ${folder} as a project because ${REASONS[reason]}.`, {
      code: 'OPEN_AS_COPY', folder, reason,
    });
  }
  return adoptFolder(folder, file, files);
}
