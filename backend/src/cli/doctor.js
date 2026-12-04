#!/usr/bin/env node
/**
 * texowl doctor — check (and optionally repair) the LaTeX environment.
 *
 *   npm run doctor          report only
 *   npm run doctor -- --fix also enable MiKTeX auto-install if needed
 */
import { runDoctor, fixMiktexAutoInstall } from '../services/doctor.js';

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

const ok = (s) => `${GREEN}[ok]${RESET}   ${s}`;
const bad = (s) => `${RED}[miss]${RESET} ${s}`;
const warn = (s) => `${YELLOW}[warn]${RESET} ${s}`;

const wantFix = process.argv.includes('--fix');

const report = await runDoctor();

console.log(`\n${BOLD}TexOwl Environment${RESET}\n`);
console.log(`  OS:   ${report.os}`);
console.log(`  Node: ${report.node}`);
console.log(`  TeX:  ${report.distribution || 'not found'}\n`);

for (const t of report.tools) {
  if (t.found) {
    console.log('  ' + ok(`${t.name.padEnd(9)} ${t.version}`));
  } else {
    console.log('  ' + (t.required ? bad : warn)(`${t.name.padEnd(9)} not found${t.required ? ' (required)' : ' (optional)'}`));
  }
}

if (report.distribution === 'MiKTeX') {
  if (report.miktexAutoInstall === '1') {
    console.log('  ' + ok('MiKTeX auto-install enabled (headless compiles safe)'));
  } else if (wantFix) {
    try {
      await fixMiktexAutoInstall();
      console.log('  ' + ok('MiKTeX auto-install was OFF — enabled it for you'));
      report.problems = report.problems.filter((p) => !p.includes('auto-install'));
    } catch (e) {
      console.log('  ' + bad(`Could not enable MiKTeX auto-install: ${e.message}`));
    }
  } else {
    console.log('  ' + warn('MiKTeX auto-install is OFF — headless compiles can hang. Re-run with --fix'));
  }
}

console.log('');
if (report.problems.length === 0 || (wantFix && report.problems.every((p) => p.includes('auto-install')))) {
  console.log(`${GREEN}${BOLD}Ready to compile!${RESET}\n`);
  process.exit(0);
} else {
  console.log(`${RED}${BOLD}Problems found:${RESET}`);
  for (const p of report.problems) console.log(`  - ${p}`);
  console.log(`\nInstall guides:`);
  console.log(`  Windows: https://miktex.org/download`);
  console.log(`  macOS:   https://www.tug.org/mactex/  (or: brew install --cask mactex-no-gui)`);
  console.log(`  Linux:   sudo apt install texlive-full latexmk  (Debian/Ubuntu)\n`);
  process.exit(1);
}
