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
 * Resolve a relative file path inside a project, guarding against traversal.
 * Returns the absolute path, or null if the id or path escapes the project dir.
 */
export function resolveInProject(projectId, relPath) {
  if (!isSafeProjectId(projectId)) return null;
  if (typeof relPath !== 'string') return null;
  const root = customRoots.get(projectId) || path.join(projectsDir, projectId);
  const abs = path.resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}
