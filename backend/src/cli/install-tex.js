#!/usr/bin/env node
/**
 * texowl install-tex — guided LaTeX distribution setup.
 *
 *   npm run install-tex
 *
 * Detects the OS and what's already installed, then either confirms
 * you're ready or walks you through installing. On Windows it can run
 * the winget install for you (with confirmation); on other platforms it
 * prints the exact commands. Never installs silently.
 */
import { createInterface } from 'readline';
import { spawn } from 'child_process';
import os from 'os';
import { runDoctor, fixMiktexAutoInstall } from '../services/doctor.js';

const GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', BOLD = '\x1b[1m', RESET = '\x1b[0m';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, res));

function runLive(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.on('close', (code) => resolve(code));
    child.on('error', () => resolve(-1));
  });
}

console.log(`\n${BOLD}TexOwl — LaTeX Setup${RESET}\n`);
console.log('Checking your environment (first run can take ~30s)…\n');

const report = await runDoctor();
const platform = os.platform();

if (report.ready) {
  console.log(`${GREEN}${BOLD}Everything is already installed — ready to compile!${RESET}`);
  console.log(`  Distribution: ${report.distribution}\n`);
  rl.close();
  process.exit(0);
}

console.log(`  Detected OS: ${report.os}`);
console.log(`  TeX distribution: ${report.distribution || `${RED}none found${RESET}`}\n`);

const missingRequired = report.tools.filter((t) => t.required && !t.found);

if (missingRequired.length === 0 && report.distribution === 'MiKTeX' && report.miktexAutoInstall !== '1') {
  // Only the auto-install setting is wrong — offer the one-line fix
  console.log(`${YELLOW}Your MiKTeX is installed but auto-install of missing packages is off.${RESET}`);
  console.log('Without it, compiling a document that needs a new package hangs on a hidden prompt.\n');
  const yn = await ask('Enable MiKTeX auto-install now? [Y/n] ');
  if (yn.trim().toLowerCase() !== 'n') {
    try {
      await fixMiktexAutoInstall();
      console.log(`${GREEN}Done — you're ready to compile.${RESET}\n`);
    } catch (e) {
      console.log(`${RED}Failed: ${e.message}${RESET}`);
      console.log('Run manually:  initexmf --set-config-value=[MPM]AutoInstall=1\n');
    }
  }
  rl.close();
  process.exit(0);
}

console.log(`${BOLD}A LaTeX distribution is needed. Options:${RESET}\n`);

if (platform === 'win32') {
  console.log('  [1] Install MiKTeX via winget (recommended — I can run it for you)');
  console.log('  [2] Download the MiKTeX installer yourself: https://miktex.org/download');
  console.log('  [3] Cancel\n');
  const choice = (await ask('Choose [1/2/3]: ')).trim();

  if (choice === '1') {
    console.log(`\nRunning: ${BOLD}winget install MiKTeX.MiKTeX${RESET}`);
    console.log('(winget will show its own progress and license prompt)\n');
    const code = await runLive('winget', ['install', 'MiKTeX.MiKTeX']);
    if (code === 0) {
      console.log(`\n${GREEN}Installed.${RESET} Open a NEW terminal (so PATH refreshes), then run:`);
      console.log(`  ${BOLD}npm run doctor -- --fix${RESET}\n`);
    } else if (code === -1) {
      console.log(`\n${RED}winget not found.${RESET} Install MiKTeX manually: https://miktex.org/download\n`);
    } else {
      console.log(`\n${YELLOW}winget exited with code ${code}.${RESET} If it needs elevation, rerun this in an Administrator terminal, or install manually: https://miktex.org/download\n`);
    }
  } else if (choice === '2') {
    console.log('\nAfter installing, run:  npm run doctor -- --fix\n');
  }
} else if (platform === 'darwin') {
  console.log('  With Homebrew (recommended):');
  console.log(`    ${BOLD}brew install --cask mactex-no-gui${RESET}      (~2 GB, everything you need)`);
  console.log('  Or the full MacTeX installer: https://www.tug.org/mactex/\n');
  console.log('After installing, run:  npm run doctor\n');
} else {
  console.log('  Debian/Ubuntu:   sudo apt install texlive-full latexmk');
  console.log('  Fedora:          sudo dnf install texlive-scheme-full latexmk');
  console.log('  Arch:            sudo pacman -S texlive-most\n');
  console.log('  (texlive-full is large; texlive-latex-extra + latexmk covers most documents)\n');
  console.log('After installing, run:  npm run doctor\n');
}

rl.close();
