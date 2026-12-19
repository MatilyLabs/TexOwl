import { execFile } from 'child_process';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { promisify } from 'util';
import { projectPath, buildPath, resolveInProject } from '../config/paths.js';
import { logger } from '../utils/logger.js';

const execFileP = promisify(execFile);

/**
 * SyncTeX bridge. The compiler always runs with -synctex=1, so every build
 * dir holds <main>.synctex.gz. The synctex CLI speaks in PDF points
 * (72 dpi) with a TOP-LEFT origin for both subcommands — verified
 * empirically against MiKTeX's synctex 1.5.
 */

// TeX jobname: basename without extension (chapters/main.tex -> main)
const baseOf = (file) => {
  const base = path.basename(file);
  return base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
};

function ensureSynctexFile(projectId, mainFile) {
  const outDir = buildPath(projectId);
  const gz = path.join(outDir, `${baseOf(mainFile)}.synctex.gz`);
  if (!fs.existsSync(gz)) {
    const err = new Error('No SyncTeX data yet. Compile the project first.');
    err.status = 404;
    throw err;
  }
  return outDir;
}

// --- Pages the viewer shows turned (landscape pages) ----------------------
//
// pdflscape marks a page as turned a quarter turn in the viewer and typesets
// its contents turned the other way, so the reader sees them upright.
// SyncTeX knows of neither turn: it records the contents as TeX laid them
// out, not turned, starting at the point they are turned around (so mostly
// beyond the right edge of the paper). What the viewer shows is that layout
// moved by a fixed distance, which follows from that point alone.

const SP_PER_POINT = 65781.76; // TeX scaled points in one PDF point
const MIN_TURNED_SIZE = 144; // points; turned page contents are much larger
const turnedOrigins = new Map(); // synctex file -> { stamp, pages: Map(page -> {h, v}) }

/**
 * For every page with turned contents: the point they are turned around, in
 * PDF points from the top left of the page as TeX made it, which is how the
 * synctex tool gives and takes positions.
 *
 * The turned box is recognised by where TeX thinks it is: a large box that
 * starts at (or beyond) the right edge of the box holding it. It is turned
 * around its left end on the baseline of the line it stands in.
 */
export function findTurnedOrigins(synctexText) {
  // The header ends where the records start. It names every file TeX read,
  // so it can be long.
  const contentAt = synctexText.indexOf('\nContent:');
  const preamble = synctexText.slice(0, contentAt === -1 ? 20000 : contentAt);
  const header = (name, fallback) => {
    const match = new RegExp(`^${name}:(-?\\d+)`, 'm').exec(preamble);
    return match ? Number(match[1]) : fallback;
  };
  const unit = header('Unit', 1) / SP_PER_POINT;
  const scale = (unit * header('Magnification', 1000)) / 1000;
  // XeTeX, run the way latexmk runs it (writing .xdv), counts positions from
  // one inch inside the paper and names that inch here; otherwise this is 0.
  // The synctex tool adds it to every position (not magnified), so the same
  // goes for the origin.
  const offset = { h: header('X Offset', 0) * unit, v: header('Y Offset', 0) * unit };
  const pages = new Map();
  let page = 0;
  let stack = [];
  let start = synctexText.indexOf('\n{');
  while (start !== -1 && start < synctexText.length) {
    let end = synctexText.indexOf('\n', start + 1);
    if (end === -1) end = synctexText.length;
    const kind = synctexText[start + 1];
    if (kind === '{') {
      page = Number(synctexText.slice(start + 2, end));
      stack = [];
    } else if (kind === '}') {
      page = 0;
    } else if (page && !pages.has(page)) {
      if (kind === '[' || kind === '(') {
        const match = /^.\d+,\d+(?:,\d+)?:(-?\d+),(-?\d+):(-?\d+),(-?\d+),/.exec(synctexText.slice(start + 1, end));
        const box = match
          ? { h: match[1] * scale, v: match[2] * scale, width: match[3] * scale, height: match[4] * scale }
          : { h: 0, v: 0, width: 0, height: 0 };
        box.line = kind === '('; // a horizontal box: a line with a baseline
        let holder = null;
        for (let index = stack.length - 1; index >= 0 && !holder; index -= 1) {
          if (stack[index].width > 0) holder = stack[index];
        }
        if (holder && box.width > MIN_TURNED_SIZE && box.height > MIN_TURNED_SIZE
          && box.h >= holder.h + holder.width - 1) {
          // The baseline is read from a line: the box itself, or the line it
          // stands in. A vertical box's own v is not the same in every
          // engine (pdfTeX and XeTeX record its baseline, LuaTeX its top).
          const inside = stack[stack.length - 1];
          const line = !box.line && inside && inside.line ? inside : box;
          pages.set(page, { h: box.h + offset.h, v: line.v + offset.v });
        }
        stack.push(box);
      } else if (kind === ']' || kind === ')') {
        stack.pop();
      }
    }
    start = end;
  }
  return pages;
}

function turnedOriginOf(gzPath, page) {
  try {
    const stat = fs.statSync(gzPath);
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    let known = turnedOrigins.get(gzPath);
    if (!known || known.stamp !== stamp) {
      const text = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('latin1');
      known = { stamp, pages: findTurnedOrigins(text) };
      turnedOrigins.clear(); // one file is enough: the project being worked on
      turnedOrigins.set(gzPath, known);
    }
    return known.pages.get(page) || null;
  } catch {
    return null;
  }
}

// How far the viewer's picture of a turned page is from SyncTeX's layout.
const turnedShift = (shown, origin) => ({
  x: shown.height - origin.h - origin.v,
  y: origin.h - origin.v,
});

/**
 * A point of the page as the viewer shows it -> the point SyncTeX knows.
 * `shown`: { rotation: 90 | 180 | 270 (clockwise), width, height } with the
 * size of the page before it is turned, in points. `origin`: see above.
 */
export function fromShownPoint(shown, origin, x, y) {
  if (!shown) return { x, y };
  if (shown.rotation === 90 && origin) {
    const shift = turnedShift(shown, origin);
    return { x: x - shift.x, y: y - shift.y };
  }
  // The page is turned and its contents are not.
  if (shown.rotation === 90) return { x: y, y: shown.height - x };
  if (shown.rotation === 180) return { x: shown.width - x, y: shown.height - y };
  if (shown.rotation === 270) return { x: shown.width - y, y: x };
  return { x, y };
}

/** The point SyncTeX knows -> the point of the page as the viewer shows it. */
export function toShownPoint(shown, origin, x, y) {
  if (!shown) return { x, y };
  if (shown.rotation === 90 && origin) {
    const shift = turnedShift(shown, origin);
    return { x: x + shift.x, y: y + shift.y };
  }
  if (shown.rotation === 90) return { x: shown.height - y, y: x };
  if (shown.rotation === 180) return { x: shown.width - x, y: shown.height - y };
  if (shown.rotation === 270) return { x: y, y: shown.width - x };
  return { x, y };
}

async function runSynctex(args, cwd) {
  try {
    const { stdout } = await execFileP('synctex', args, {
      cwd, timeout: 15000, windowsHide: true,
    });
    return stdout;
  } catch (cause) {
    // The failure's own text is the command line with this computer's
    // folders: it goes to the log, never into a reply.
    logger.warn(`synctex ${args[0]} failed: ${cause.message.split('\n')[0]}`);
    const err = new Error(cause.code === 'ENOENT'
      ? 'SyncTeX was not found. It comes with the TeX distribution.'
      : 'SyncTeX could not look that up.');
    err.status = 500;
    throw err;
  }
}

/**
 * PDF position → source location (inverse search).
 * `shown` says how the viewer shows the page when it shows it turned (see
 * fromShownPoint); x and y are then a point of that picture.
 * @returns {{file: string|null, line: number, column: number}}
 *          file is project-relative, or null if outside the project
 *          (e.g. a class/package file).
 */
export async function syncEdit(projectId, mainFile, page, x, y, shown = null) {
  const outDir = ensureSynctexFile(projectId, mainFile);
  const pdfName = `${baseOf(mainFile)}.pdf`;
  const origin = shown ? turnedOriginOf(path.join(outDir, `${baseOf(mainFile)}.synctex.gz`), page) : null;
  const point = fromShownPoint(shown, origin, x, y);

  const stdout = await runSynctex(
    ['edit', '-o', `${page}:${point.x}:${point.y}:${pdfName}`], outDir,
  );

  const input = /^Input:(.+)$/m.exec(stdout)?.[1]?.trim();
  const line = parseInt(/^Line:(-?\d+)$/m.exec(stdout)?.[1] ?? '-1', 10);
  const column = parseInt(/^Column:(-?\d+)$/m.exec(stdout)?.[1] ?? '-1', 10);

  if (!input || line < 1) {
    const err = new Error('No source location found at that position.');
    err.status = 404;
    throw err;
  }

  // Map the absolute input path back to a project-relative one
  const srcRoot = path.resolve(projectPath(projectId));
  const abs = path.resolve(input);
  let file = null;
  if (abs === srcRoot || abs.startsWith(srcRoot + path.sep)) {
    file = path.relative(srcRoot, abs).replace(/\\/g, '/');
  }

  return { file, line, column };
}

/**
 * Source location → PDF position (forward search).
 * With `shown` (how the viewer shows the page the line is on, see
 * fromShownPoint) the answer is a place in that picture.
 * @returns {{page: number, x, y, h, v, width, height, records}} coordinates
 *          in PDF points, top-left origin; h/v is the containing box origin.
 *          `records`: every place SyncTeX gives for the line, each of the
 *          same form, in reading order.
 */
export async function syncView(projectId, mainFile, file, line, column = 1, shown = null) {
  const outDir = ensureSynctexFile(projectId, mainFile);
  const pdfName = `${baseOf(mainFile)}.pdf`;

  const absSource = resolveInProject(projectId, file);
  if (!absSource) {
    const err = new Error('Invalid source path.');
    err.status = 400;
    throw err;
  }

  const stdout = await runSynctex(
    ['view', '-i', `${line}:${column}:${absSource}`, '-o', pdfName], outDir,
  );

  const found = viewRecords(stdout);
  if (!found.length) {
    const err = new Error('No PDF location found for that line.');
    err.status = 404;
    throw err;
  }

  // The first record is SyncTeX's own answer. A line that spreads over
  // several lines of the PDF (a paragraph written on one source line) has a
  // record for each, and they do not come in reading order: all of them go
  // along, in reading order, so the viewer can pick the one that holds the
  // word at the cursor.
  const gz = path.join(outDir, `${baseOf(mainFile)}.synctex.gz`);
  const places = found.slice(0, MAX_RECORDS).map((record) => placeOf(record, gz, shown));
  const records = [...places].sort((a, b) => a.page - b.page || a.v - b.v || a.x - b.x);
  return { ...places[0], records };
}

const MAX_RECORDS = 64;

/** Every place `synctex view` gives, in the order it gives them. */
export function viewRecords(stdout) {
  const records = [];
  const record = /^Page:(\d+)\r?\nx:(-?[\d.]+)\r?\ny:(-?[\d.]+)\r?\nh:(-?[\d.]+)\r?\nv:(-?[\d.]+)\r?\nW:(-?[\d.]+)\r?\nH:(-?[\d.]+)/gm;
  for (const match of stdout.matchAll(record)) {
    const [page, x, y, h, v, width, height] = match.slice(1).map(Number);
    if (page >= 1) records.push({ page, x, y, h, v, width, height });
  }
  return records;
}

// One record of `synctex view` as the viewer will mark it.
function placeOf(record, gz, shown) {
  const found = { ...record };
  const { page } = found;
  const origin = shown ? turnedOriginOf(gz, page) : null;
  // SyncTeX sometimes names a box that does not hold the place it found, or
  // the box around all turned contents instead of a line in it (empty with
  // pdfTeX and LuaTeX, as large as the contents with XeTeX). The place
  // itself is right and lies on the baseline: mark one text line there, at
  // the viewer's default width.
  const allTurned = origin && found.height > MIN_TURNED_SIZE
    && Math.abs(found.h - origin.h) < 1 && Math.abs(found.v - origin.v) < 1;
  const holds = !allTurned && found.width > 0
    && found.x >= found.h - 1 && found.x <= found.h + found.width + 1
    && found.y >= found.v - found.height - 2 && found.y <= found.v + 2;
  if (!holds && Number.isFinite(found.x) && Number.isFinite(found.y)) {
    found.h = found.x;
    found.v = found.y + 2;
    found.width = 0;
    found.height = 10;
  }
  if (!shown) return found;

  const point = toShownPoint(shown, origin, found.x, found.y);
  // The box: its corner above the start of the baseline and the one at the
  // end of the baseline, as shown.
  const one = toShownPoint(shown, origin, found.h, found.v - found.height);
  const other = toShownPoint(shown, origin, found.h + found.width, found.v);
  return {
    page,
    x: point.x,
    y: point.y,
    h: Math.min(one.x, other.x),
    v: Math.max(one.y, other.y),
    width: Math.abs(other.x - one.x),
    height: Math.abs(other.y - one.y),
  };
}
