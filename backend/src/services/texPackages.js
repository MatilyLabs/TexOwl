/**
 * Missing-package support: find "file not found" errors in a compile log,
 * map each file to the TeX package that contains it, and build the install
 * commands for MiKTeX (miktex packages) or TeX Live (tlmgr).
 */
import path from 'path';
import { runTool } from './texToolchain.js';

/** File types that come from TeX packages (a missing .png is the user's). */
const PACKAGE_FILE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,80}\.(sty|cls|clo|cfg|def|fd|ldf|bbx|cbx|lbx|dbx|bst|tex|tfm|pfb|otf|ttf|map|enc|lua|mkii|mkiv)$/;
export const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/;

/**
 * Pull the files a compile could not find out of a TeX log.
 * @returns {{file: string, line: number|null}[]} unique, in log order
 */
export function findMissingFiles(logText = '') {
  const found = new Map();
  const add = (file, line = null) => {
    const name = path.basename(String(file).trim());
    if (PACKAGE_FILE.test(name) && !found.has(name)) found.set(name, { file: name, line });
  };
  const lines = logText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const lineNo = (() => {
      const fle = l.match(/^(?:\.[\\/])?[^:\n]+?\.\w+:(\d+):/);
      return fle ? parseInt(fle[1], 10) : null;
    })();
    let m;
    // LaTeX Error: File `chemfig.sty' not found.
    if ((m = l.match(/LaTeX Error: File [`']([^'`]+)' not found/))) add(m[1], lineNo);
    // ! I can't find file `foo.tex'.   (\input of a package file)
    else if ((m = l.match(/I can't find file [`']([^'`]+)'/))) add(m[1], lineNo);
    // ! Font T1/cmr/m/n/10=ecrm1000 at 10.0pt not loadable: Metric (TFM) file not found.
    else if ((m = l.match(/Font \\?[^=\s]+=([A-Za-z0-9._-]+)(?: at [\d.]+pt)? not loadable: Metric \(TFM\) file not found/))) add(`${m[1]}.tfm`, lineNo);
    // Package biblatex Error: Style 'ieee' not found.   (bibliography style)
    else if ((m = l.match(/Package biblatex Error: (?:Bibliography |Citation )?[Ss]tyle '([^']+)' not found/))) add(`${m[1]}.bbx`, lineNo);
    // fontspec: The font "Foo" cannot be found.  -> not mappable to a file, skip
  }
  return [...found.values()];
}

// ---------------------------------------------------------------------------
// MiKTeX: one "list" call returns every package with its file list (~1 s).

let miktexIndex = null;
let miktexIndexAt = 0;

export function parseMiktexList(text) {
  const byFile = new Map();
  const installed = new Map();
  for (const row of text.split(/\r?\n/)) {
    const [id, isInstalled, files] = row.split('|');
    if (!id || !files || !PACKAGE_NAME.test(id)) continue;
    installed.set(id, isInstalled === 'true');
    for (const f of files.split(';')) {
      const base = f.split('/').pop().toLowerCase();
      if (!base) continue;
      if (!byFile.has(base)) byFile.set(base, []);
      byFile.get(base).push(id);
    }
  }
  return { byFile, installed };
}

let miktexIndexLoading = null;

async function loadMiktexIndex({ refresh = false } = {}) {
  if (!refresh && miktexIndex && Date.now() - miktexIndexAt < 10 * 60 * 1000) return miktexIndex;
  // One lookup at a time: two MiKTeX package tools running together fight
  // over the package database lock and one of them fails.
  if (!miktexIndexLoading) {
    const list = () => runTool('miktex', ['packages', 'list', '--template', '{id}|{isInstalled}|{runFiles}'], { timeout: 120000 });
    miktexIndexLoading = (async () => {
      let out;
      try {
        out = await list();
      } catch {
        await new Promise((r) => setTimeout(r, 1500)); // lock held by a compile that just ended
        out = await list();
      }
      miktexIndex = parseMiktexList(out);
      miktexIndexAt = Date.now();
      return miktexIndex;
    })().finally(() => { miktexIndexLoading = null; });
  }
  return miktexIndexLoading;
}

export function invalidatePackageIndex() {
  miktexIndex = null;
}

/** Prefer the package named after the file (chemfig.sty -> chemfig). */
function pickPackage(file, candidates) {
  const stem = file.replace(/\.[^.]+$/, '').toLowerCase();
  return candidates.find((c) => c.toLowerCase() === stem) || candidates[0];
}

// ---------------------------------------------------------------------------
// TeX Live: tlmgr search --global --file /name.sty
//
//   tlmgr: package repository https://... (verified)
//   chemfig:
//   	texmf-dist/tex/latex/chemfig/chemfig.sty

export function parseTlmgrSearch(text, file) {
  const out = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const pkg = raw.match(/^([A-Za-z0-9][A-Za-z0-9._+-]*):\s*$/);
    if (pkg) { current = pkg[1]; continue; }
    if (current && /^\s+\S/.test(raw) && raw.trim().split('/').pop().toLowerCase() === file.toLowerCase()) {
      if (!out.includes(current)) out.push(current);
    }
  }
  return out;
}

/**
 * Map missing files to packages.
 * @returns {Promise<{file, package?: string, installed?: boolean, error?: string}[]>}
 */
export async function resolvePackages(files, distribution) {
  const results = [];
  if (distribution?.kind === 'miktex') {
    let index;
    try {
      index = await loadMiktexIndex();
    } catch (e) {
      return files.map((file) => ({ file, error: `Could not read the MiKTeX package list: ${e.message.split('\n')[0]}` }));
    }
    for (const file of files) {
      const candidates = index.byFile.get(file.toLowerCase()) || [];
      if (!candidates.length) {
        results.push({ file, error: 'No TeX package contains this file. If it is your own file, add it to the project.' });
        continue;
      }
      const pkg = pickPackage(file, candidates);
      results.push({ file, package: pkg, installed: Boolean(index.installed.get(pkg)) });
    }
    return results;
  }

  if (distribution?.kind === 'texlive') {
    for (const file of files) {
      try {
        const out = await runTool('tlmgr', ['search', '--global', '--file', `/${file}`], { timeout: 120000 });
        const candidates = parseTlmgrSearch(out, file);
        if (!candidates.length) {
          results.push({ file, error: 'No TeX package contains this file. If it is your own file, add it to the project.' });
        } else {
          results.push({ file, package: pickPackage(file, candidates) });
        }
      } catch (e) {
        const text = `${e.stdout || ''}${e.stderr || ''}${e.message}`;
        results.push({
          file,
          error: /tlmgr is disabled|distribution-managed|not supported/i.test(text)
            ? 'This TeX Live is managed by your system package manager, so TexOwl cannot look packages up. Install the matching texlive-* package with apt, dnf or pacman, or switch to the Full package.'
            : /unable to download|Network|cannot contact|host/i.test(text)
              ? 'Could not reach the TeX Live package server. Check your internet connection.'
              : `Package lookup failed: ${text.split('\n').find((x) => x.trim()) || 'unknown error'}`,
        });
      }
    }
    return results;
  }

  return files.map((file) => ({ file, error: 'No TeX distribution found. Open TeX setup to install one.' }));
}

/**
 * The steps that install packages on this distribution. A font-map refresh
 * follows on MiKTeX: without it, the next compile embeds blurry bitmap
 * fonts for any newly installed font package.
 */
export function installPackageSteps(packages, distribution) {
  const names = [...new Set(packages)].filter((p) => PACKAGE_NAME.test(p));
  if (!names.length) throw new Error('No valid package names.');
  if (distribution?.kind === 'miktex') {
    return [
      { title: `Install ${names.join(', ')}`, tool: 'miktex', args: ['packages', 'install', ...names] },
      { title: 'Refresh the font maps', tool: 'initexmf', args: ['--mkmaps'] },
    ];
  }
  if (distribution?.kind === 'texlive') {
    return [{ title: `Install ${names.join(', ')}`, tool: 'tlmgr', args: ['install', ...names] }];
  }
  throw new Error('No TeX distribution that TexOwl can install packages into.');
}

/** The command a user can run themselves when TexOwl cannot (admin rights). */
export function manualInstallCommand(packages, distribution) {
  const names = packages.filter((p) => PACKAGE_NAME.test(p)).join(' ');
  if (distribution?.kind === 'miktex') return `miktex packages install ${names}`;
  if (process.platform === 'win32') return `tlmgr install ${names}   (in an Administrator terminal)`;
  return `sudo tlmgr install ${names}`;
}

/**
 * "Download common packages": what most theses, papers and posters use.
 * MiKTeX gets a curated package list (filtered against its database);
 * TeX Live gets the equivalent collections.
 */
const COMMON_MIKTEX = [
  'amsmath', 'amsfonts', 'mathtools', 'thmtools', 'tools', 'bm', 'siunitx', 'mhchem', 'chemfig',
  'pgf', 'pgfplots', 'tikz-cd', 'circuitikz', 'forest', 'pgfgantt',
  'graphics', 'caption', 'float', 'wrapfig', 'placeins', 'subfig',
  'booktabs', 'multirow', 'makecell', 'tabularx', 'threeparttable', 'longtable', 'colortbl',
  'tcolorbox', 'listings', 'algorithm2e', 'algorithmicx', 'algorithms', 'enumitem', 'dirtree',
  'fontawesome5', 'psnfss', 'lm', 'cm-super', 'microtype', 'csquotes', 'babel-english',
  'geometry', 'fancyhdr', 'titlesec', 'xcolor', 'hyperref', 'cleveref', 'url', 'xurl',
  'biblatex', 'biber-windows-x64', 'natbib', 'todonotes', 'lipsum', 'beamer', 'standalone', 'latexmk',
];
const COMMON_TEXLIVE = [
  'collection-latexrecommended', 'collection-latexextra', 'collection-pictures',
  'collection-mathscience', 'collection-fontsrecommended', 'collection-bibtexextra', 'collection-binextra',
];

export async function commonPackages(distribution) {
  if (distribution?.kind === 'miktex') {
    const index = await loadMiktexIndex({ refresh: true });
    const missing = COMMON_MIKTEX.filter((id) => index.installed.has(id) && !index.installed.get(id));
    return { packages: missing, alreadyInstalled: COMMON_MIKTEX.length - missing.length };
  }
  if (distribution?.kind === 'texlive') return { packages: COMMON_TEXLIVE, alreadyInstalled: 0 };
  throw new Error('No TeX distribution that TexOwl can install packages into.');
}
