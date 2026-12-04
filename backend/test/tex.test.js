/**
 * Unit tests for TeX setup helpers (no TeX installation needed).
 *   node --test test/tex.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMissingFiles, parseTlmgrSearch, parseMiktexList, installPackageSteps } from '../src/services/texPackages.js';
import { installPlans, fixSteps } from '../src/services/texSetup.js';
import { candidateBinDirs } from '../src/services/texToolchain.js';

test('findMissingFiles reads every missing-file error style', () => {
  const log = [
    './poster.tex:12: LaTeX Error: File `chemfig.sty\' not found.',
    '! LaTeX Error: File `a0poster.cls\' not found.',
    '! LaTeX Error: File `chemfig.sty\' not found.', // duplicate
    '! Font T1/cmr/m/n/10=ecrm1000 at 10.0pt not loadable: Metric (TFM) file not found.',
    '! Package biblatex Error: Style \'ieee\' not found.',
    '! I can\'t find file `pstricks.tex\'.',
    '! LaTeX Error: File `figure1.png\' not found.', // the user's image, not a package
    '! LaTeX Error: File `../../etc/passwd.sty\' not found.', // reduced to a basename
    'LaTeX Warning: Citation `x\' undefined.',
  ].join('\n');
  assert.deepEqual(findMissingFiles(log), [
    { file: 'chemfig.sty', line: 12 },
    { file: 'a0poster.cls', line: null },
    { file: 'ecrm1000.tfm', line: null },
    { file: 'ieee.bbx', line: null },
    { file: 'pstricks.tex', line: null },
    { file: 'passwd.sty', line: null },
  ]);
  assert.deepEqual(findMissingFiles(''), []);
});

test('parseTlmgrSearch picks packages whose file matches exactly', () => {
  const out = [
    'tlmgr: package repository https://mirror.ctan.org/systems/texlive/tlnet (verified)',
    'chemfig:',
    '\ttexmf-dist/tex/latex/chemfig/chemfig.sty',
    'other-pkg:',
    '\ttexmf-dist/tex/latex/other/notchemfig.sty',
  ].join('\n');
  assert.deepEqual(parseTlmgrSearch(out, 'chemfig.sty'), ['chemfig']);
  assert.deepEqual(parseTlmgrSearch('', 'x.sty'), []);
});

test('parseMiktexList builds a file index and install state', () => {
  const idx = parseMiktexList([
    'a0poster|false|texmf/tpm/packages/a0poster.tpm;texmf/tex/latex/a0poster/a0poster.cls',
    'chemfig|true|texmf/tex/latex/chemfig/chemfig.sty',
    'bad id|true|x.sty',
  ].join('\n'));
  assert.deepEqual(idx.byFile.get('a0poster.cls'), ['a0poster']);
  assert.equal(idx.installed.get('chemfig'), true);
  assert.equal(idx.installed.get('a0poster'), false);
  assert.equal(idx.byFile.has('x.sty'), false);
});

test('package install steps validate names and refresh MiKTeX font maps', () => {
  const steps = installPackageSteps(['chemfig', '--evil', 'a b'], { kind: 'miktex' });
  assert.deepEqual(steps[0].args, ['packages', 'install', 'chemfig']);
  assert.deepEqual(steps[1].args, ['--mkmaps']);
  assert.deepEqual(installPackageSteps(['biber'], { kind: 'texlive' })[0].args, ['install', 'biber']);
  assert.throws(() => installPackageSteps(['--x'], { kind: 'miktex' }));
  assert.throws(() => installPackageSteps(['chemfig'], null));
});

test('install plans: runnable on Windows with winget, manual elsewhere', () => {
  const win = installPlans({ platform: 'win32', packageManagers: ['winget'] });
  assert.ok(win.lite.steps.every((s) => s.kind === 'run'));
  assert.ok(win.full.steps.some((s) => s.args?.join(' ') === 'packages upgrade complete'));
  const winNoWinget = installPlans({ platform: 'win32', packageManagers: [] });
  assert.equal(winNoWinget.lite.steps[0].kind, 'manual');

  for (const platform of ['darwin', 'linux']) {
    for (const pms of [[], ['brew'], ['apt-get'], ['dnf'], ['pacman']]) {
      const plans = installPlans({ platform, packageManagers: pms });
      for (const plan of [plans.lite, plans.full]) {
        assert.ok(plan.steps.length > 0, `${platform} ${pms} ${plan.id}`);
        assert.ok(plan.steps.every((s) => s.kind === 'manual'), 'admin installs are never run by TexOwl');
        assert.ok(plan.license?.url);
      }
    }
  }
  assert.match(installPlans({ platform: 'linux', packageManagers: ['apt-get'] }).full.steps[0].display, /texlive-full/);
});

test('fixSteps only knows fixed actions', () => {
  assert.equal(fixSteps('rm -rf /', {}), null);
  assert.equal(fixSteps('install-perl', { packageManagers: [] }), null);
  assert.equal(fixSteps('install-perl', { packageManagers: ['winget'] })[0].tool, 'winget');
});

test('candidateBinDirs covers MiKTeX, TeX Live and MacTeX locations', () => {
  const win = candidateBinDirs({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', ProgramFiles: 'C:\\Program Files' }, home: 'C:\\Users\\u' });
  assert.ok(win.some((d) => d.includes('MiKTeX')));
  const mac = candidateBinDirs({ platform: 'darwin', env: {}, home: '/Users/u' });
  assert.equal(mac[0], '/Library/TeX/texbin');
});
