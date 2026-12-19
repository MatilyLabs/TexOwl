import fs from 'fs';
import path from 'path';
import { TextDecoder } from 'util';
import { projectPath, resolveInProject } from '../config/paths.js';

const envLimit = (name, fallback) => {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// TexOwl on a desktop works on the user's own disk, so the limits are
// generous: a project (and an unpacked archive) is capped as a whole, which
// still stops a damaged or malicious archive from filling the disk, and one
// figure or font may be up to 1 GB. A hosted version sets lower values
// through the TEXOWL_MAX_* variables below.
const GB = 1024 * 1024 * 1024;
const MAX_PROJECT_BYTES = envLimit('TEXOWL_MAX_PROJECT_BYTES', 4 * GB);

export const FILE_LIMITS = Object.freeze({
  maxTextBytes: envLimit('TEXOWL_MAX_TEXT_BYTES', 2 * 1024 * 1024),
  // One binary file (figure, PDF, font). Kept well below 2 GB, the most Node
  // can read into one buffer, so no code path that reads a whole file fails.
  maxBinaryBytes: envLimit('TEXOWL_MAX_BINARY_BYTES', GB),
  maxUploadFiles: envLimit('TEXOWL_MAX_UPLOAD_FILES', 20),
  // All files of one project; also the most an archive may unpack to.
  maxProjectBytes: MAX_PROJECT_BYTES,
  // The .zip file itself (compressed). 4 GB is the most the classic zip format can hold.
  maxArchiveBytes: envLimit('TEXOWL_MAX_ARCHIVE_BYTES', 4 * GB),
  maxArchiveEntries: envLimit('TEXOWL_MAX_ARCHIVE_ENTRIES', 20000),
  maxProjectFiles: envLimit('TEXOWL_MAX_PROJECT_FILES', 2000),
  maxPathDepth: envLimit('TEXOWL_MAX_PATH_DEPTH', 15),
  maxPathLength: envLimit('TEXOWL_MAX_PATH_LENGTH', 512),
  maxSegmentLength: envLimit('TEXOWL_MAX_NAME_LENGTH', 120),
});

export const TEXT_EXTENSIONS = new Set([
  '.tex', '.bib', '.txt', '.md', '.sty', '.cls',
  '.bst', '.bbl', '.def', '.cfg', '.bbx', '.cbx', '.lbx',
  '.dtx', '.ins', '.ltx', '.fd', '.clo', '.ldf', '.ist',
  // Inputs LaTeX reads at compile time: data for pgfplots/csvsimple/datatool,
  // figures exported as TikZ/PGF code (matplotlib, Inkscape PDF+LaTeX), Lua
  // for LuaLaTeX, and pdfx metadata. All plain text, editable like .tex.
  '.csv', '.dat', '.tsv', '.tikz', '.pgf', '.pdf_tex', '.lua', '.xmpdata',
]);
// .eps: PostScript figures common in older papers and journal templates;
// LaTeX converts them to PDF at compile time (epstopdf, restricted shell escape).
// .otf/.ttf: fonts loaded with fontspec (XeLaTeX/LuaLaTeX) from the project folder.
export const BINARY_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.eps', '.otf', '.ttf']);
// Binary files with no in-app preview: shown as a download card in the editor.
export const FONT_EXTENSIONS = new Set(['.otf', '.ttf']);
export const ALLOWED_EXTENSIONS = new Set([...TEXT_EXTENSIONS, ...BINARY_EXTENSIONS]);

export const IGNORED_BUILD_SUFFIXES = Object.freeze([
  '.synctex.gz', '.fdb_latexmk', '.aux', '.log', '.out', '.toc',
  '.lof', '.lot', '.fls', '.blg', '.nav', '.snm', '.vrb', '.dvi', '.xdv',
]);

export function isIgnoredBuildArtifact(filePath) {
  const lowerName = path.basename(filePath).toLowerCase();
  return IGNORED_BUILD_SUFFIXES.some((suffix) => lowerName.endsWith(suffix));
}

// Device names of Windows. A file with one of them cannot be opened by other
// programs (Git among them), whatever follows the name: "con.tex", "con .tex".
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3]|conin\$|conout\$) *(?:\.|$)/i;
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const WINDOWS_FORBIDDEN = /[<>:"|?*]/u;

export function validateRelativePath(input, { kind = 'file', requireAllowedExtension = true } = {}) {
  if (typeof input !== 'string' || input.length === 0) {
    return { ok: false, error: 'A path is required.' };
  }
  if (input.includes('\\') || input.startsWith('/') || path.isAbsolute(input)) {
    return { ok: false, error: 'Only relative project paths are allowed.' };
  }

  const normalized = input.normalize('NFC');
  if (normalized.length > FILE_LIMITS.maxPathLength) {
    return { ok: false, error: `Path must be ${FILE_LIMITS.maxPathLength} characters or fewer.` };
  }

  const segments = normalized.split('/');
  if (segments.length > FILE_LIMITS.maxPathDepth) {
    return { ok: false, error: `Folders may be at most ${FILE_LIMITS.maxPathDepth} levels deep.` };
  }

  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      return { ok: false, error: 'Empty, dot, and parent path segments are not allowed.' };
    }
    if (segment !== segment.trim() || segment.endsWith('.') || segment.length > FILE_LIMITS.maxSegmentLength) {
      return { ok: false, error: `Each name must be trimmed and at most ${FILE_LIMITS.maxSegmentLength} characters.` };
    }
    if (segment.startsWith('.') || segment.startsWith('-')) {
      return { ok: false, error: 'Names cannot begin with a dot or hyphen.' };
    }
    if (CONTROL_OR_BIDI.test(segment) || WINDOWS_FORBIDDEN.test(segment)) {
      return { ok: false, error: 'The name contains unsafe or unsupported characters.' };
    }
    if (WINDOWS_RESERVED_NAME.test(segment) || segment.toLowerCase() === '.git') {
      return { ok: false, error: 'That name is reserved and cannot be used.' };
    }
  }

  const extension = kind === 'file' ? path.extname(segments.at(-1)).toLowerCase() : '';
  if (kind === 'file' && requireAllowedExtension && !ALLOWED_EXTENSIONS.has(extension)) {
    return {
      ok: false,
      error: `Unsupported file type. Allowed: ${[...ALLOWED_EXTENSIONS].join(', ')}`,
    };
  }

  return { ok: true, path: segments.join('/'), extension };
}

/**
 * The path of something that is already in the project or in its history. A
 * folder opened from disk may hold names TexOwl would not make itself (a
 * leading dot or hyphen, accents written as two characters, as macOS does).
 * They are used exactly as they are: never refused for their looks, never
 * rewritten into another name.
 */
export function validateExistingPath(input, { kind = 'file' } = {}) {
  if (typeof input !== 'string' || input.length === 0) {
    return { ok: false, error: 'A path is required.' };
  }
  if (input.includes('\\') || input.startsWith('/') || path.isAbsolute(input)) {
    return { ok: false, error: 'Only relative project paths are allowed.' };
  }
  const segments = input.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.includes('\0')) {
      return { ok: false, error: 'Empty, dot, and parent path segments are not allowed.' };
    }
    if (segment.toLowerCase() === '.git') {
      return { ok: false, error: 'That name is reserved and cannot be used.' };
    }
  }
  return { ok: true, path: input, extension: kind === 'file' ? path.extname(segments.at(-1)).toLowerCase() : '' };
}

/**
 * The path a save goes to. A file that is there keeps its name; only a new
 * file must have a name TexOwl makes.
 */
export function validateSavePath(projectId, input) {
  const existing = validateExistingPath(input);
  if (existing.ok) {
    const absolutePath = resolveInProject(projectId, existing.path);
    try {
      if (absolutePath && fs.statSync(absolutePath).isFile()) return existing;
    } catch { /* not there: a new file */ }
  }
  return validateRelativePath(input, { kind: 'file' });
}

/** Why this text cannot be saved, or null: { status, message }. */
export function textContentProblem(content) {
  if (typeof content !== 'string') return { status: 400, message: 'File content must be text.' };
  // Not a matter of size: no smaller version of it could be saved either.
  if (content.includes('\0')) return { status: 415, message: 'Text files cannot contain null bytes.' };
  const tooLarge = validateTextContent(content);
  return tooLarge ? { status: 413, message: tooLarge } : null;
}

export function validateTextContent(content) {
  if (typeof content !== 'string') return 'File content must be text.';
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > FILE_LIMITS.maxTextBytes) {
    return `Text files may be at most ${Math.floor(FILE_LIMITS.maxTextBytes / 1024 / 1024)} MB.`;
  }
  if (content.includes('\0')) return 'Text files cannot contain null bytes.';
  return null;
}

/** "10 MB", "4 GB": a limit in words. */
export function formatLimit(bytes) {
  if (bytes >= GB) return `${Math.floor(bytes / GB * 10) / 10} GB`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.floor(bytes / 1024))} KB`;
  return `${Math.max(1, Math.floor(bytes / 1024 / 1024))} MB`;
}

/**
 * A binary file checked by its size and its first bytes only, so a large file
 * never has to be held in memory. `head` holds at least the first 16 bytes
 * (fewer if the file is shorter).
 */
export function validateBinaryHead(head, extension, size) {
  const ext = extension.toLowerCase();
  if (size > FILE_LIMITS.maxBinaryBytes) {
    return `Binary files may be at most ${formatLimit(FILE_LIMITS.maxBinaryBytes)}.`;
  }
  const buffer = head;
  const matches =
    (ext === '.pdf' && buffer.subarray(0, 5).toString('ascii') === '%PDF-') ||
    (ext === '.png' && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    ((ext === '.jpg' || ext === '.jpeg') && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
    (ext === '.webp' && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') ||
    // Plain EPS, or a "DOS EPS binary" with a TIFF/WMF preview (C5 D0 D3 C6)
    (ext === '.eps' && (buffer.subarray(0, 10).toString('ascii') === '%!PS-Adobe'
      || buffer.subarray(0, 4).equals(Buffer.from([0xc5, 0xd0, 0xd3, 0xc6])))) ||
    // OpenType with CFF outlines ("OTTO"), or TrueType outlines (0x00010000 or
    // Apple's "true"); either extension may hold either kind.
    ((ext === '.otf' || ext === '.ttf') && (
      buffer.subarray(0, 4).toString('latin1') === 'OTTO'
      || buffer.subarray(0, 4).equals(Buffer.from([0x00, 0x01, 0x00, 0x00]))
      || buffer.subarray(0, 4).toString('latin1') === 'true'));

  return matches ? null : `The file contents do not match the ${ext} extension.`;
}

/**
 * A file on disk, checked like validateFileBuffer. Binary files are read for
 * their first bytes only; text files (at most a few MB) are read whole.
 */
export function validateFileOnDisk(filePath, extension) {
  let size;
  try { size = fs.statSync(filePath).size; } catch { return 'The file could not be read.'; }
  const ext = extension.toLowerCase();
  if (TEXT_EXTENSIONS.has(ext) && size > FILE_LIMITS.maxTextBytes) {
    return `Text files may be at most ${formatLimit(FILE_LIMITS.maxTextBytes)}.`;
  }
  try {
    if (TEXT_EXTENSIONS.has(ext)) return validateFileBuffer(fs.readFileSync(filePath), ext);
    const head = Buffer.alloc(16);
    const fd = fs.openSync(filePath, 'r');
    let length;
    try { length = fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    return validateBinaryHead(head.subarray(0, length), ext, size);
  } catch {
    return 'The file could not be read.';
  }
}

export function validateFileBuffer(buffer, extension) {
  if (!Buffer.isBuffer(buffer)) return 'Invalid upload data.';
  const ext = extension.toLowerCase();

  if (TEXT_EXTENSIONS.has(ext)) {
    if (buffer.length > FILE_LIMITS.maxTextBytes) {
      return `Text files may be at most ${Math.floor(FILE_LIMITS.maxTextBytes / 1024 / 1024)} MB.`;
    }
    if (buffer.includes(0)) return 'Text files cannot contain null bytes.';
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return 'Text files must contain valid UTF-8 text.';
    }
    return null;
  }

  return validateBinaryHead(buffer.subarray(0, 16), ext, buffer.length);
}

export function extensionsMatch(source, target) {
  return path.extname(source).toLowerCase() === path.extname(target).toLowerCase();
}

export function getProjectUsage(projectId) {
  const root = projectPath(projectId);
  let files = 0;
  let bytes = 0;

  // Counts the project's own files. A folder opened from disk may also be a
  // Git repository or hold node_modules, build files and links: none of that
  // is project content, and counting it made every save fail once a
  // repository grew past the file limit.
  const visit = (directory) => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const absolute = path.join(directory, entry.name);
      let stat;
      try { stat = fs.lstatSync(absolute); } catch { continue; }
      if (stat.isSymbolicLink()) continue; // never followed (see resolveInProject)
      if (stat.isDirectory()) visit(absolute);
      else if (stat.isFile() && !isIgnoredBuildArtifact(entry.name)) {
        files += 1;
        bytes += stat.size;
      }
    }
  };

  visit(root);
  return { files, bytes };
}

export function checkProjectCapacity(projectId, { additionalFiles = 0, additionalBytes = 0, replacedBytes = 0 } = {}) {
  let usage;
  try {
    usage = getProjectUsage(projectId);
  } catch (error) {
    return error.message;
  }
  if (usage.files + additionalFiles > FILE_LIMITS.maxProjectFiles) {
    return `Project file limit reached (${FILE_LIMITS.maxProjectFiles} files).`;
  }
  if (usage.bytes - replacedBytes + additionalBytes > FILE_LIMITS.maxProjectBytes) {
    return `Project storage limit reached (${formatLimit(FILE_LIMITS.maxProjectBytes)}).`;
  }
  return null;
}

export function safeHeaderFilename(name) {
  return path.basename(name).replace(/["\r\n]/g, '_');
}

/**
 * A Content-Disposition header for downloading `name`. Headers hold only
 * Latin-1, so the real name goes in the encoded form (filename*) and a plain
 * ASCII one beside it for old clients.
 */
export function attachmentHeader(name) {
  const base = path.basename(name).replace(/[\r\n]/g, '_');
  const extension = path.extname(base);
  const plain = (text) => text.normalize('NFKD').replace(/[^ -~]/g, '').replace(/[\\"%;]/g, '_').trim();
  const ascii = `${plain(base.slice(0, base.length - extension.length)) || 'file'}${plain(extension)}`;
  const encoded = encodeURIComponent(base).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Multer (busboy) reads the multipart filename as Latin-1, but browsers send
 * it as UTF-8 bytes, so "ü" arrives as "Ã¼". Re-read those bytes as UTF-8
 * when they form valid UTF-8; plain ASCII names are unchanged.
 */
export function uploadedFileName(name) {
  if (typeof name !== 'string' || !/[\u0080-\u00ff]/.test(name) || /[^\u0000-\u00ff]/.test(name)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? name : decoded;
}
