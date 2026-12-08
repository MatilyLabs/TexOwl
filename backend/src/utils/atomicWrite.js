import fs from 'fs';
import path from 'path';

const LOCKED = new Set(['EPERM', 'EACCES', 'EBUSY']);

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Why a save failed, in words the editor can show. */
export function describeWriteError(error) {
  if (error?.code === 'ENOSPC') return 'Not saved: the disk is full.';
  if (LOCKED.has(error?.code)) return 'Not saved: another program is holding the file, or it is read-only.';
  if (error?.code === 'EISDIR') return 'Not saved: a folder has this name.';
  return 'Not saved: the file could not be written.';
}

/**
 * Write a file so that it is never left half-written: the text goes to a
 * temporary file beside it, which then replaces the original in one step.
 * A crash, a full disk or a killed process leaves the old file intact.
 *
 * On Windows the replace fails while another program holds the file open
 * (a cloud client, antivirus, a PDF viewer). It is retried briefly, then the
 * file is written in place as before, so a lock never turns into a lost save.
 */
export function writeFileAtomic(destination, data) {
  const temporary = path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.${process.pid}.texowl-tmp`,
  );
  fs.writeFileSync(temporary, data);
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        fs.renameSync(temporary, destination);
        return;
      } catch (error) {
        if (!LOCKED.has(error.code)) throw error;
        if (attempt >= 4) break;
        pause(25 * (attempt + 1));
      }
    }
    fs.writeFileSync(destination, data);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
