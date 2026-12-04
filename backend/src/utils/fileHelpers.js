import path from 'path';

/**
 * Sanitize a file path to prevent directory traversal attacks.
 * Removes .., leading slashes, and null bytes.
 *
 * @param {string} filePath - User-provided file path
 * @returns {string|null} Sanitized path or null if invalid
 */
export function sanitizePath(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;

  // Remove null bytes
  let cleaned = filePath.replace(/\0/g, '');

  // Normalize and remove leading slashes
  cleaned = path.normalize(cleaned).replace(/^(\.\.(\/|\\|$))+/, '');
  cleaned = cleaned.replace(/^[\/\\]+/, '');

  // Reject if it still contains ..
  if (cleaned.includes('..')) return null;

  // Reject absolute paths
  if (path.isAbsolute(cleaned)) return null;

  return cleaned || null;
}

/**
 * Determine the file type category from a file path.
 * @param {string} filePath
 * @returns {'tex'|'bib'|'image'|'style'|'other'}
 */
export function getFileType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (['.tex'].includes(ext)) return 'tex';
  if (['.bib', '.bst'].includes(ext)) return 'bib';
  if (['.png', '.jpg', '.jpeg', '.gif', '.svg', '.pdf', '.eps'].includes(ext)) return 'image';
  if (['.cls', '.sty'].includes(ext)) return 'style';
  return 'other';
}

/**
 * Get the MIME type for a file extension.
 */
export function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mimes = {
    '.tex': 'text/x-tex',
    '.bib': 'text/x-bibtex',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain',
    '.cls': 'text/x-tex',
    '.sty': 'text/x-tex',
  };
  return mimes[ext] || 'application/octet-stream';
}
