import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getProjectPath } from './storage.js';
import { getFileType } from '../utils/fileHelpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.join(__dirname, '../../templates');

/**
 * Copy a template's files into a new project directory.
 * @param {string} projectId - Target project UUID
 * @param {string} templateId - Template ID (article, report, beamer, thesis, letter)
 * @returns {Array<{path: string, type: string}>} List of copied files
 */
export function copyTemplate(projectId, templateId = 'article') {
  const templateDir = path.join(TEMPLATES_DIR, templateId);
  const projectDir = getProjectPath(projectId);
  const copiedFiles = [];

  if (!fs.existsSync(templateDir)) {
    // Fallback: create a minimal main.tex
    const defaultContent = `\\documentclass{article}\n\\begin{document}\n\nHello, TexOwl!\n\n\\end{document}\n`;
    fs.writeFileSync(path.join(projectDir, 'main.tex'), defaultContent);
    return [{ path: 'main.tex', type: 'tex' }];
  }

  // Recursively copy template files
  const walk = (srcDir, destDir, prefix = '') => {
    fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        walk(srcPath, destPath, relativePath);
      } else {
        fs.copyFileSync(srcPath, destPath);
        copiedFiles.push({ path: relativePath, type: getFileType(entry.name) });
      }
    }
  };

  walk(templateDir, projectDir);
  return copiedFiles;
}
