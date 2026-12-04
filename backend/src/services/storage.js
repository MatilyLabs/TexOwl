import path from 'path';
import fs from 'fs';
import { sanitizePath } from '../utils/fileHelpers.js';
import { projectPath } from '../config/paths.js';

/**
 * Get the absolute path to a project's directory.
 * @param {string} projectId
 * @returns {string}
 */
export function getProjectPath(projectId) {
  return projectPath(projectId);
}

/**
 * Create a project directory on disk.
 */
export function createProjectDirectory(projectId) {
  const dir = getProjectPath(projectId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Delete a project directory and all its files.
 */
export function deleteProjectDirectory(projectId) {
  const dir = getProjectPath(projectId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Read a file from a project.
 * @param {string} projectId
 * @param {string} filePath - Relative path within the project
 * @returns {string} File content as UTF-8 text
 */
export function readFile(projectId, filePath) {
  const safePath = sanitizePath(filePath);
  const fullPath = path.join(getProjectPath(projectId), safePath);

  // Security: ensure path stays within project directory
  if (!fullPath.startsWith(getProjectPath(projectId))) {
    throw new Error('Path traversal detected');
  }

  return fs.readFileSync(fullPath, 'utf-8');
}

/**
 * Write content to a file in a project.
 * Creates parent directories if needed.
 */
export function writeFile(projectId, filePath, content) {
  const safePath = sanitizePath(filePath);
  const fullPath = path.join(getProjectPath(projectId), safePath);

  if (!fullPath.startsWith(getProjectPath(projectId))) {
    throw new Error('Path traversal detected');
  }

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });

  if (Buffer.isBuffer(content)) {
    fs.writeFileSync(fullPath, content);
  } else {
    fs.writeFileSync(fullPath, content, 'utf-8');
  }
}

/**
 * Delete a file from a project.
 */
export function deleteFile(projectId, filePath) {
  const safePath = sanitizePath(filePath);
  const fullPath = path.join(getProjectPath(projectId), safePath);

  if (!fullPath.startsWith(getProjectPath(projectId))) {
    throw new Error('Path traversal detected');
  }

  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
}

/**
 * List all files in a project directory recursively.
 * @returns {Array<{path: string, type: string, size: number}>}
 */
export function listFiles(projectId) {
  const projectDir = getProjectPath(projectId);
  if (!fs.existsSync(projectDir)) return [];

  const results = [];
  const walk = (dir, prefix = '') => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), relativePath);
      } else {
        const stat = fs.statSync(path.join(dir, entry.name));
        results.push({ path: relativePath, size: stat.size });
      }
    }
  };
  walk(projectDir);
  return results;
}
