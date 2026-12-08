import fs from 'fs';
import { isUtf8 } from 'node:buffer';

// Edit-conflict detection for text files.
//
// Every load hands the editor a version (a hash of the text). A save carries
// the version the editor started from plus an id for that editor window. The
// save is refused when the file on disk has since been changed by anyone else:
// another window, another program, or a delete. A window may always overwrite
// what it wrote itself, so its own saves can overlap in flight without false
// alarms.

// cyrb53: a fast 53-bit string hash (not for security, only change detection).
export function contentVersion(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// absolute path -> { clientId, version } of the last save through TexOwl
const lastWriter = new Map();

/**
 * Decide whether a save may go ahead.
 * Returns null when it may, or { reason: 'changed' | 'deleted', message,
 * version }, where version is that of the file on disk now (null when it is
 * gone): what the user is asked about.
 *
 * Saves without a baseVersion (older clients, scripts) are never refused.
 *
 * A forced save ("Keep my version") is the answer to such a question, so it
 * says which file it answers for: overVersion, the version from the refusal
 * (null: the file was gone). It replaces that file and no other; when the
 * file has changed again since, the save is refused again and the user is
 * asked about the new change. A forced save without overVersion always goes
 * ahead.
 */
export function checkSaveConflict(absolutePath, {
  baseVersion, clientId, content, force, overVersion,
}) {
  let expected = baseVersion;
  if (force) {
    if (overVersion === undefined) return null;
    expected = overVersion;
  } else if (baseVersion == null) {
    return null;
  }
  if (!fs.existsSync(absolutePath)) {
    if (force && expected === null) return null; // asked about a deleted file: write it again
    return { reason: 'deleted', message: 'This file was deleted or renamed outside this window.', version: null };
  }
  const current = contentVersion(fs.readFileSync(absolutePath, 'utf8'));
  if (current === expected) return null;
  if (current === contentVersion(content)) return null; // same text already on disk
  const writer = lastWriter.get(absolutePath);
  if (clientId && writer && writer.clientId === clientId && writer.version === current) return null;
  return { reason: 'changed', message: 'This file was changed in another window or program.', version: current };
}

export const NOT_UTF8_MESSAGE = 'This file is not saved as UTF-8 (it may be Latin-1 or Windows-1252), so TexOwl cannot '
  + 'show or edit it without damaging its accented letters. It still compiles as it is. To edit it here, save it as UTF-8 '
  + 'in another editor first.';

export const NOT_TEXT_MESSAGE = 'This file contains data that is not text (null bytes), so TexOwl cannot show or edit '
  + 'it. It is left exactly as it is.';

/** Why these bytes cannot be shown and edited as text, or null: { code, message }. */
export function unreadableText(bytes) {
  if (!isUtf8(bytes)) return { code: 'NOT_UTF8', message: NOT_UTF8_MESSAGE };
  // The editor could show it, but no save of it would be accepted.
  if (bytes.includes(0)) return { code: 'NOT_TEXT', message: NOT_TEXT_MESSAGE };
  return null;
}

/** The same for a file; null when it is fine or not there. */
export function unreadableTextFile(absolutePath) {
  try { return unreadableText(fs.readFileSync(absolutePath)); } catch { return null; }
}

/**
 * The editor works with "\n" line ends. A file that uses Windows line ends
 * (CRLF) keeps them when it is saved, so its first edit does not rewrite
 * every line (and show the whole file as changed in History).
 */
export function keepLineEndings(absolutePath, content) {
  if (typeof content !== 'string' || content.includes('\r')) return content;
  let current;
  try { current = fs.readFileSync(absolutePath, 'utf8'); } catch { return content; }
  const crlf = current.split('\r\n').length - 1;
  if (crlf === 0) return content;
  const lf = current.split('\n').length - 1 - crlf;
  return crlf > lf ? content.replace(/\n/g, '\r\n') : content;
}

/** Record a successful save and return the new version. */
export function recordSave(absolutePath, { clientId, content }) {
  const version = contentVersion(content);
  lastWriter.set(absolutePath, { clientId: clientId || null, version });
  return version;
}
