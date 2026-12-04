/**
 * Low-level access to the user's TeX installation.
 *
 * - Finds TeX distributions that are installed but not on this process's
 *   PATH (the usual case right after an install, because a running process
 *   never sees PATH changes) and adds their bin folder to process.env.PATH,
 *   so compiles and child tools pick them up without a restart.
 * - Runs TeX tools with an argument array, never a shell string. Windows
 *   .bat wrappers (tlmgr) go through cmd.exe, so every argument passed here
 *   must already be validated against a strict pattern by the caller.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileP = promisify(execFile);
const isWin = process.platform === 'win32';
const EXE = isWin ? '.exe' : '';

/** Strict pattern for anything that ends up as a command-line argument. */
export const SAFE_ARG = /^[A-Za-z0-9][A-Za-z0-9._+\-/=[\]]{0,120}$/;

function listYears(root) {
  try {
    return fs.readdirSync(root).filter((d) => /^20\d\d$/.test(d)).sort().reverse();
  } catch {
    return [];
  }
}

/** Folders where a TeX distribution's executables usually live, best first. */
export function candidateBinDirs({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const dirs = [];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const progFiles = [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean);
    dirs.push(path.join(local, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'));
    for (const pf of progFiles) dirs.push(path.join(pf, 'MiKTeX', 'miktex', 'bin', 'x64'));
    for (const root of ['C:\\texlive', path.join(home, 'texlive')]) {
      for (const year of listYears(root)) {
        for (const arch of ['windows', 'win64', 'win32']) dirs.push(path.join(root, year, 'bin', arch));
      }
    }
  } else {
    if (platform === 'darwin') dirs.push('/Library/TeX/texbin');
    for (const root of ['/usr/local/texlive', path.join(home, 'texlive'), path.join(home, '.local', 'texlive')]) {
      for (const year of listYears(root)) {
        let arches = [];
        try { arches = fs.readdirSync(path.join(root, year, 'bin')); } catch { /* none */ }
        for (const arch of arches) dirs.push(path.join(root, year, 'bin', arch));
      }
    }
  }
  return dirs;
}

function pathKey(env = process.env) {
  return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
}

/**
 * If pdflatex is not reachable through PATH but an installed distribution
 * exists in a known folder, prepend that folder to process.env.PATH.
 * @returns {string|null} the folder that was added, or null
 */
export function ensureTexOnPath() {
  const key = pathKey();
  const current = (process.env[key] || '').split(path.delimiter).filter(Boolean);
  const has = (exe) => current.some((d) => fs.existsSync(path.join(d, exe)));
  const prepend = [];

  // latexmk on Windows needs Perl; Strawberry Perl's installer only updates
  // PATH for processes started after it.
  if (isWin && !has('perl.exe') && fs.existsSync('C:\\Strawberry\\perl\\bin\\perl.exe')) {
    prepend.push('C:\\Strawberry\\perl\\bin', 'C:\\Strawberry\\c\\bin');
  }
  let found = null;
  if (!has(`pdflatex${EXE}`)) {
    found = candidateBinDirs().find((d) => fs.existsSync(path.join(d, `pdflatex${EXE}`))) || null;
    if (found) prepend.unshift(found);
  }
  if (prepend.length) process.env[key] = [...prepend, ...current].join(path.delimiter);
  return found;
}

/** Resolve a tool through PATH. Returns the full path or null. */
export function whichTool(name) {
  const key = pathKey();
  const exts = isWin ? ['.exe', '.bat', '.cmd'] : [''];
  for (const dir of (process.env[key] || '').split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const full = path.join(dir, name + ext);
      try {
        // lstat, not stat: Windows "app execution aliases" such as winget.exe
        // are reparse points that stat() cannot open (EACCES).
        const st = fs.lstatSync(full);
        if (st.isFile() || st.isSymbolicLink()) return full;
      } catch { /* keep looking */ }
    }
  }
  return null;
}

/**
 * Build [command, args] for spawning a tool. Windows .bat/.cmd files cannot
 * be spawned directly, so they run through cmd.exe; arguments must be
 * pre-validated with SAFE_ARG because cmd.exe re-parses them.
 */
const SAFE_FLAG = /^--?[a-z][a-z0-9-]*(=[A-Za-z0-9[\]._=/-]+)?$/;

export function commandFor(name, args = []) {
  const resolved = whichTool(name);
  if (isWin && resolved && /\.(bat|cmd)$/i.test(resolved)) {
    for (const a of args) {
      if (!SAFE_ARG.test(a) && !SAFE_FLAG.test(a)) throw new Error(`Refusing unsafe argument: ${a}`);
    }
    if (/[&|<>^%"\s]/.test(resolved)) throw new Error(`Refusing tool path with shell characters: ${resolved}`);
    return [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', resolved, ...args]];
  }
  return [resolved || name, args];
}

/** Run a tool to completion and capture its output. */
export async function runTool(name, args, { timeout = 60000, cwd } = {}) {
  const [cmd, argv] = commandFor(name, args);
  const { stdout, stderr } = await execFileP(cmd, argv, {
    timeout, cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  });
  return `${stdout}${stderr ? `\n${stderr}` : ''}`;
}

/** Which TeX distribution answers to "pdflatex". */
export async function detectDistribution() {
  try {
    const out = await runTool('pdflatex', ['--version'], { timeout: 30000 });
    const first = out.split('\n')[0].trim();
    if (/miktex/i.test(out)) {
      const m = out.match(/MiKTeX\s+([\d.]+)/i);
      return { kind: 'miktex', name: 'MiKTeX', version: m ? m[1] : null, banner: first };
    }
    if (/tex live/i.test(out)) {
      const m = out.match(/TeX Live\s+(\d{4})/i);
      return { kind: 'texlive', name: 'TeX Live', version: m ? m[1] : null, banner: first };
    }
    return { kind: 'other', name: 'TeX', version: null, banner: first };
  } catch {
    return null;
  }
}

/** System package managers we know how to describe install commands for. */
export function detectPackageManagers() {
  const names = process.platform === 'win32' ? ['winget']
    : process.platform === 'darwin' ? ['brew']
      : ['apt-get', 'dnf', 'pacman'];
  return names.filter((n) => whichTool(n));
}
