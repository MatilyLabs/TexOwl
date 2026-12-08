import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Single source of truth for all runtime data locations.
 * Everything lives under backend/data/ (gitignored).
 */
export const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '../../data');

export const projectsDir = path.join(dataDir, 'projects');
export const buildsDir = path.join(dataDir, 'builds');
export const uploadQuarantineDir = path.join(dataDir, 'upload-quarantine');
export const repositoriesDir = path.join(dataDir, 'repositories');
export const objectStoreDir = path.join(dataDir, 'object-store');
export const historyTempDir = path.join(dataDir, 'history-temp');
// Made on the first push of a project to GitHub, not at start-up.
export const githubDir = path.join(dataDir, 'github');

for (const dir of [
  dataDir,
  projectsDir,
  buildsDir,
  uploadQuarantineDir,
  repositoriesDir,
  objectStoreDir,
  historyTempDir,
]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * A project id must be a single safe path segment (we generate UUIDs).
 * This is the containment root of every path guard below — an id with
 * separators or dots would let the guard's own root escape the data dir.
 */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const isSafeProjectId = (projectId) =>
  typeof projectId === 'string' && SAFE_ID.test(projectId);

function assertSafeId(projectId) {
  if (!isSafeProjectId(projectId)) {
    const err = new Error('Invalid project id');
    err.status = 400;
    throw err;
  }
}

/**
 * Projects the user saved in a folder of their own choice. Their files live
 * there and are edited in place; every other project lives in projectsDir.
 * Filled from the database at start-up and whenever such a project is made.
 */
const customRoots = new Map();

export function registerProjectLocation(projectId, folder) {
  if (!isSafeProjectId(projectId)) return;
  if (folder) customRoots.set(projectId, path.resolve(folder));
  else customRoots.delete(projectId);
}

/** [projectId, folder] for every project kept in a folder the user chose. */
export const customProjectFolders = () => [...customRoots.entries()];

/** True when the project's files live in a folder the user chose. */
export const hasCustomLocation = (projectId) => customRoots.has(projectId);

/** Absolute path to a project's source directory. */
export const projectPath = (projectId) => {
  assertSafeId(projectId);
  return customRoots.get(projectId) || path.join(projectsDir, projectId);
};

/** Absolute path to a project's persistent build (aux/output) directory. */
export const buildPath = (projectId) => {
  assertSafeId(projectId);
  return path.join(buildsDir, projectId);
};

/** Server-owned bare Git repository, deliberately outside the source tree. */
export const repositoryPath = (projectId) => {
  assertSafeId(projectId);
  return path.join(repositoriesDir, `${projectId}.git`);
};

/**
 * The small repository a push to GitHub is made in: it holds what was
 * fetched from GitHub and the pushed commits, and borrows the file contents
 * from the history repository. Deleting it loses nothing.
 */
export const publishRepositoryPath = (projectId) => {
  assertSafeId(projectId);
  return path.join(githubDir, `${projectId}.git`);
};

/**
 * Resolve a relative file path inside a project, guarding against traversal.
 * Returns the absolute path, or null if the id or path escapes the project dir.
 */
export function resolveInProject(projectId, relPath) {
  if (!isSafeProjectId(projectId)) return null;
  if (typeof relPath !== 'string') return null;
  if (!namesProjectContent(relPath)) return null;
  const root = customRoots.get(projectId) || path.join(projectsDir, projectId);
  const abs = path.resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  if (!staysInsideAfterLinks(root, abs)) return null;
  return abs;
}

const isGitData = (name) => name.toLowerCase() === '.git';
// Windows reads these as something else than the name they look like:
// "x:stream" is another stream of file x, a backslash separates folders, and
// a dot or space at the end of a name is dropped (".git." is ".git").
const WINDOWS_REWRITES = process.platform === 'win32' ? /[:\\]|[. ]$/ : null;

/**
 * Every route reaches the disk through resolveInProject, so what no request
 * may name is refused here, once: a path that steps out of or back through
 * folders, a name Windows would turn into another one, and Git data. A
 * project kept in the user's own folder may be a Git repository of theirs,
 * or hold one: its .git is never TexOwl's to read, change, move or delete.
 */
function namesProjectContent(relPath) {
  if (relPath === '') return true; // the project folder itself
  return relPath.split('/').every((name) => name !== ''
    && name !== '.' && name !== '..'
    && !name.includes('\0')
    && !isGitData(name)
    && !(WINDOWS_REWRITES && WINDOWS_REWRITES.test(name)));
}

/**
 * True when a file stands where a folder of this path would have to be
 * ("main.tex/new.tex"): nothing can be created, saved or moved there.
 */
export function blockedByFile(projectId, absolutePath) {
  const root = customRoots.get(projectId) || path.join(projectsDir, projectId);
  let folder = path.dirname(absolutePath);
  while (folder.length > root.length) {
    try {
      if (!fs.statSync(folder).isDirectory()) return true;
    } catch { /* not there yet: it would be created */ }
    folder = path.dirname(folder);
  }
  return false;
}

const realPath = (p) => {
  try { return fs.realpathSync.native(p); } catch { return null; }
};

/**
 * A folder opened from disk may contain links (symlinks, junctions). A path
 * that goes through one must still end up inside the project, or reading or
 * saving it would reach files elsewhere on the computer. Checked on the
 * deepest part of the path that exists (a new file's folder).
 */
function staysInsideAfterLinks(root, abs) {
  const realRoot = realPath(root);
  if (!realRoot) return true; // the project folder itself is missing: nothing to follow
  let existing = abs;
  while (existing !== root && !fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  const real = realPath(existing);
  if (!real) return true; // a dangling link: nothing can be read through it
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) return false;
  // The name as the disk has it: on Windows "GIT~1" is another name of ".git".
  return !path.relative(realRoot, real).split(path.sep).some(isGitData);
}
