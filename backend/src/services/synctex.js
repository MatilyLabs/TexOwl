import { execFile } from 'child_process';
import path from 'path';
import fs from 'fs';
import { promisify } from 'util';
import { projectPath, buildPath, resolveInProject } from '../config/paths.js';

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

async function runSynctex(args, cwd) {
  const { stdout } = await execFileP('synctex', args, {
    cwd, timeout: 15000, windowsHide: true,
  });
  return stdout;
}

/**
 * PDF position → source location (inverse search).
 * @returns {{file: string|null, line: number, column: number}}
 *          file is project-relative, or null if outside the project
 *          (e.g. a class/package file).
 */
export async function syncEdit(projectId, mainFile, page, x, y) {
  const outDir = ensureSynctexFile(projectId, mainFile);
  const pdfName = `${baseOf(mainFile)}.pdf`;

  const stdout = await runSynctex(
    ['edit', '-o', `${page}:${x}:${y}:${pdfName}`], outDir,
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
 * @returns {{page: number, x, y, h, v, width, height}} coordinates in
 *          PDF points, top-left origin; h/v is the containing box origin.
 */
export async function syncView(projectId, mainFile, file, line, column = 1) {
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

  const num = (name) => parseFloat(new RegExp(`^${name}:(-?[\\d.]+)$`, 'm').exec(stdout)?.[1] ?? 'NaN');
  const page = parseInt(/^Page:(\d+)$/m.exec(stdout)?.[1] ?? '0', 10);

  if (!page) {
    const err = new Error('No PDF location found for that line.');
    err.status = 404;
    throw err;
  }

  return {
    page,
    x: num('x'), y: num('y'),
    h: num('h'), v: num('v'),
    width: num('W'), height: num('H'),
  };
}
