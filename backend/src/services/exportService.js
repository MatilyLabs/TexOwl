import archiver from 'archiver';
import { getProjectPath } from './storage.js';

/**
 * Export a project as a ZIP buffer.
 * @param {string} projectId
 * @param {string} projectName - Used as the root folder name in the ZIP
 * @returns {Promise<Buffer>} ZIP file as buffer
 */
export async function exportProjectAsZip(projectId, projectName = 'project') {
  const projectDir = getProjectPath(projectId);

  return new Promise((resolve, reject) => {
    const chunks = [];
    const archive = archiver('zip', { zlib: { level: 9 } });

    archive.on('data', (chunk) => chunks.push(chunk));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);

    archive.directory(projectDir, projectName);
    archive.finalize();
  });
}
