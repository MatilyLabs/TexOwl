import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  detectDistribution, detectPackageManagers, ensureTexOnPath, runTool, whichTool,
} from './texToolchain.js';

const TOOLS = [
  { name: 'latexmk',  required: true },
  { name: 'pdflatex', required: true },
  { name: 'xelatex',  required: false },
  { name: 'lualatex', required: false },
  { name: 'biber',    required: false },
  { name: 'bibtex',   required: false },
];

async function probeTool({ name, required }) {
  const location = whichTool(name);
  try {
    const out = await runTool(name, ['--version'], { timeout: 30000 });
    const firstLine = out.split('\n').find((l) => l.trim())?.trim() || '';
    return { name, required, found: true, runs: true, version: firstLine };
  } catch {
    // Present but failing to start (MiKTeX's latexmk without Perl) is a
    // different problem from not installed at all.
    return { name, required, found: Boolean(location), runs: false, version: null };
  }
}

/**
 * MiKTeX only: check whether missing packages install automatically.
 * If AutoInstall is off/ask, headless compiles HANG on a GUI prompt.
 */
async function probeMiktexAutoInstall() {
  try {
    const out = await runTool('initexmf', ['--show-config-value=[MPM]AutoInstall'], { timeout: 15000 });
    return out.trim(); // '1' = yes, '0' = no, '2' = ask (dangerous headless)
  } catch {
    return null;
  }
}

/** Enable MiKTeX auto-install so headless compiles never hang on a prompt. */
export async function fixMiktexAutoInstall() {
  await runTool('initexmf', ['--set-config-value=[MPM]AutoInstall=1'], { timeout: 30000 });
}

/**
 * Compile a one-line document end to end. A green check means a real PDF
 * came out, not just that an executable exists.
 */
async function smokeTest(useLatexmk) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-check-'));
  try {
    fs.writeFileSync(path.join(dir, 'check.tex'),
      '\\documentclass{article}\n\\begin{document}\nTexOwl check: $E=mc^2$.\n\\end{document}\n');
    const started = Date.now();
    const args = ['-interaction=nonstopmode', '-shell-restricted', 'check.tex'];
    let output = '';
    try {
      output = useLatexmk
        ? await runTool('latexmk', ['-pdf', ...args], { timeout: 180000, cwd: dir })
        : await runTool('pdflatex', args, { timeout: 180000, cwd: dir });
    } catch (e) {
      output = `${e.stdout || ''}${e.stderr || ''}${e.message}`;
    }
    const ok = fs.existsSync(path.join(dir, 'check.pdf'));
    return {
      ok,
      engine: useLatexmk ? 'latexmk' : 'pdflatex',
      durationMs: Date.now() - started,
      output: ok ? '' : output.slice(-2000),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const biberPackage = (kind) => (kind === 'miktex'
  ? (process.platform === 'win32' ? 'biber-windows-x64' : 'biber')
  : 'biber');

/**
 * Full environment report.
 *
 * status: 'ready'   — a real test document compiled
 *         'almost'  — TeX is installed but something blocks compiling
 *         'missing' — no TeX distribution found
 * issues: [{id, severity: 'error'|'warning', message, fix?}] where fix is
 *         {type:'action', action} | {type:'packages', packages} | {type:'plan-step', step}
 *
 * `distribution` (string) and `problems` (strings) are kept for the CLI.
 */
export async function runDoctor() {
  const addedToPath = ensureTexOnPath();

  // Probe sequentially: concurrent first launches of MiKTeX tools contend
  // (package DB locks, biber self-unpack) and produce false "not found".
  const tools = [];
  for (const t of TOOLS) tools.push(await probeTool(t));
  const dist = await detectDistribution();
  const miktexAutoInstall = dist?.kind === 'miktex' ? await probeMiktexAutoInstall() : null;
  const tool = (n) => tools.find((t) => t.name === n);
  const packageManagers = detectPackageManagers();

  const issues = [];
  if (!dist) {
    issues.push({ id: 'no-tex', severity: 'error', message: 'No TeX distribution was found on this computer.' });
  } else {
    if (dist.kind === 'miktex' && miktexAutoInstall !== '1') {
      issues.push({
        id: 'miktex-autoinstall',
        severity: 'error',
        message: 'MiKTeX is set to ask before installing missing packages. TexOwl compiles in the background, so that question would never be seen and the compile would hang.',
        fix: { type: 'action', action: 'miktex-autoinstall', label: 'Turn on automatic install' },
      });
    }
    const latexmk = tool('latexmk');
    if (latexmk.found && !latexmk.runs && process.platform === 'win32' && !whichTool('perl')) {
      issues.push({
        id: 'perl',
        severity: 'error',
        message: 'latexmk is installed but cannot start because Perl is missing. latexmk is a Perl program.',
        fix: packageManagers.includes('winget')
          ? { type: 'action', action: 'install-perl', label: 'Install Strawberry Perl' }
          : { type: 'link', url: 'https://strawberryperl.com/', label: 'Download Strawberry Perl' },
      });
    } else if (!latexmk.found) {
      issues.push({
        id: 'latexmk',
        severity: 'error',
        message: 'latexmk is missing. TexOwl uses it to rerun LaTeX and biber as often as a document needs.',
        fix: { type: 'packages', packages: ['latexmk'], label: 'Install latexmk' },
      });
    }
    if (!tool('biber').runs) {
      issues.push({
        id: 'biber',
        severity: 'warning',
        message: 'biber is missing, so documents that use biblatex cannot build their bibliography.',
        fix: { type: 'packages', packages: [biberPackage(dist.kind)], label: 'Install biber' },
      });
    }
    for (const engine of ['xelatex', 'lualatex']) {
      if (!tool(engine).runs) {
        issues.push({
          id: engine,
          severity: 'warning',
          message: `${engine} is missing, so projects set to ${engine === 'xelatex' ? 'XeLaTeX' : 'LuaLaTeX'} cannot compile.`,
          fix: dist.kind === 'texlive'
            ? { type: 'packages', packages: [engine === 'xelatex' ? 'collection-xetex' : 'collection-luatex'], label: `Install ${engine}` }
            : undefined,
        });
      }
    }
    if (dist.kind === 'texlive' && dist.version && new Date().getFullYear() - Number(dist.version) >= 2) {
      issues.push({
        id: 'old-texlive',
        severity: 'warning',
        message: `TeX Live ${dist.version} is old. Its package manager can only install packages from the current release, so missing packages cannot be added. Installing the current TeX Live fixes this.`,
      });
    }
  }

  let smoke = null;
  if (dist && tool('pdflatex').runs && !issues.some((i) => i.id === 'miktex-autoinstall')) {
    smoke = await smokeTest(tool('latexmk').runs);
    if (!smoke.ok) {
      issues.push({
        id: 'smoke-test',
        severity: 'error',
        message: `A one-line test document did not compile with ${smoke.engine}.`,
        detail: smoke.output,
      });
    }
  }

  const errors = issues.filter((i) => i.severity === 'error');
  const status = !dist ? 'missing' : errors.length ? 'almost' : 'ready';

  return {
    status,
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    platform: process.platform,
    node: process.version,
    dist,
    distribution: dist?.name || null,
    tools,
    miktexAutoInstall,
    packageManagers,
    canInstallPackages: dist?.kind === 'miktex' || (dist?.kind === 'texlive' && Boolean(whichTool('tlmgr'))),
    smokeTest: smoke,
    addedToPath,
    issues,
    ready: status === 'ready',
    problems: errors.map((i) => i.message),
  };
}
