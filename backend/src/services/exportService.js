import archiver from 'archiver';
import fs from 'fs';
import path from 'path';
import { getProjectPath } from './storage.js';
import { isIgnoredBuildArtifact } from '../security/filePolicy.js';

/**
 * A project name as a folder name every system can extract: no path
 * separators or characters Windows forbids, no trailing dots or spaces.
 * Letters of any language are kept.
 */
export function exportFolderName(name) {
  const clean = String(name || '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .replace(/^[-. ]+/, '')
    .slice(0, 100)
    .trim();
  return clean || 'project';
}

/** Project content only: not Git data, node_modules, build output or links. */
function exportable(projectDir, relativePath) {
  const parts = relativePath.split(/[\\/]/);
  if (parts.some((part) => part === '.git' || part === 'node_modules' || part.endsWith('.texowl-tmp'))) return false;
  if (isIgnoredBuildArtifact(parts[parts.length - 1])) return false;
  try {
    return !fs.lstatSync(path.join(projectDir, relativePath)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * A ZIP of the project as a stream, built while it is read: pipe it to the
 * destination, listen for 'error', then call finalize(). A large project is
 * never held in memory.
 * @param {string} projectId
 * @param {string} projectName - Used as the root folder name in the ZIP
 * @returns {import('archiver').Archiver}
 */
export function createProjectZip(projectId, projectName = 'project') {
  const projectDir = getProjectPath(projectId);
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.directory(projectDir, exportFolderName(projectName), (entry) => (
    exportable(projectDir, entry.name) ? entry : false
  ));
  return archive;
}

/**
 * Export a project as a ZIP buffer (for small projects and tests; downloads
 * use createProjectZip).
 * @param {string} projectId
 * @param {string} projectName - Used as the root folder name in the ZIP
 * @returns {Promise<Buffer>} ZIP file as buffer
 */
export async function exportProjectAsZip(projectId, projectName = 'project') {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const archive = createProjectZip(projectId, projectName);
    archive.on('data', (chunk) => chunks.push(chunk));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
    archive.finalize().catch(() => {}); // reported through 'error'
  });
}
