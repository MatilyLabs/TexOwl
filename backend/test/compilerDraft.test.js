import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data-draft-test');
process.env.DATA_DIR = testDir;

let compiler;

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true });
  compiler = await import('../src/services/compiler.js');
});

after(() => {
  fs.rmSync(testDir, { recursive: true, force: true });
});

test('draft source enables graphicx placeholders without changing source text', () => {
  const source = '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}Hello\\end{document}\n';
  const draft = compiler.createDraftSource(source);

  // The option goes on the first line, so no line of the source moves.
  assert.equal(draft, `\\PassOptionsToPackage{draft}{graphicx}${source}`);
  assert.equal(draft.slice(draft.indexOf(source)), source);
  assert.equal(draft.split('\n').length, source.split('\n').length);
});

test('Windows draft compile uses MiKTeX texify instead of Perl-based latexmk', () => {
  const invocation = compiler.getDraftCompilerInvocation({
    compiler: 'pdflatex',
    fileBase: 'main',
    outDir: 'C:\\build dir\\draft',
    compileTarget: 'C:\\build dir\\draft\\wrapper.tex',
    srcDir: 'C:\\source dir',
    platform: 'win32',
  });

  assert.equal(invocation.command, 'texify');
  assert.ok(!invocation.args.some((arg) => arg.includes('latexmk')));
  assert.ok(invocation.args.includes('--engine=pdftex'));
  assert.ok(invocation.args.includes('--include-directory=C:\\source dir'));
  assert.equal(invocation.cwd, 'C:\\build dir\\draft');
  assert.ok(invocation.args.includes('--max-iterations=1'));
  assert.equal(invocation.fallback.command, 'pdflatex');
});

test('non-Windows draft compile invokes the selected engine directly', () => {
  const invocation = compiler.getDraftCompilerInvocation({
    compiler: 'xelatex',
    fileBase: 'paper',
    outDir: '/tmp/draft',
    compileTarget: '/tmp/draft/wrapper.tex',
    platform: 'linux',
  });

  assert.equal(invocation.command, 'xelatex');
  assert.equal(invocation.fallback, null);
  assert.ok(invocation.args.includes('-jobname=paper'));
});

test('nested main documents search their own folder before the recursive project tree', () => {
  const projectRoot = path.join(testDir, 'projects', 'nested-search');
  const mainDir = path.join(projectRoot, 'paper');
  const outputDir = path.join(testDir, 'builds', 'nested-search');
  const env = compiler.getProjectSearchEnv(projectRoot, mainDir, {
    TEXINPUTS: '/custom/tex',
    BIBINPUTS: '',
    BSTINPUTS: '',
  }, outputDir);
  const separator = path.delimiter;
  const portableOutput = path.resolve(outputDir).replace(/\\/g, '/');
  const portableMain = path.resolve(mainDir).replace(/\\/g, '/');
  const portableTree = `${path.resolve(projectRoot).replace(/\\/g, '/')}//`;

  assert.ok(env.TEXINPUTS.startsWith(`${portableOutput}${separator}${portableMain}${separator}${portableTree}${separator}`));
  assert.ok(env.TEXINPUTS.includes(`/custom/tex${separator}`));
  assert.ok(env.BIBINPUTS.endsWith(separator));
  assert.ok(env.BSTINPUTS.endsWith(separator));
});

test('the EPS cache mirrors the main folder and the project tree after the sources', () => {
  const projectRoot = path.join(testDir, 'projects', 'eps-search');
  const mainDir = path.join(projectRoot, 'paper');
  const cacheDir = path.join(testDir, 'builds', 'eps-search', 'eps-cache');
  const env = compiler.getProjectSearchEnv(projectRoot, mainDir, { TEXINPUTS: '' }, null, cacheDir);
  const portableCache = path.resolve(cacheDir).replace(/\\/g, '/');
  const roots = env.TEXINPUTS.split(path.delimiter);
  assert.deepEqual(roots.slice(2, 4), [`${portableCache}/paper`, `${portableCache}//`]);
  assert.ok(!env.BIBINPUTS.includes('eps-cache'));
  assert.equal(compiler.epsCachePath(cacheDir, 'paper/figures/a.eps'),
    path.join(cacheDir, 'paper', 'figures', 'a-eps-converted-to.pdf'));
});

test('reference convergence only retries mappings already written to the auxiliary file', () => {
  const log = "Package natbib Warning: Citation `ref84' on page 1 undefined.\n"
    + "LaTeX Warning: Reference `tab:results' on page 2 undefined.\n";

  assert.equal(compiler.needsReferenceConvergence(log, '\\bibcite{ref84}{{1}{2024}}'), true);
  assert.equal(compiler.needsReferenceConvergence(log, '\\newlabel{tab:results}{{1}{2}}'), true);
  assert.equal(compiler.needsReferenceConvergence(log, '\\bibcite{another-key}{{1}{2024}}'), false);
});

test('draft and normal PDFs resolve from isolated build directories', () => {
  const normalDir = path.join(testDir, 'builds', 'drafttest');
  const draftDir = path.join(normalDir, 'draft');
  fs.mkdirSync(draftDir, { recursive: true });
  fs.writeFileSync(path.join(normalDir, 'main.pdf'), '%PDF-normal');
  fs.writeFileSync(path.join(draftDir, 'main.pdf'), '%PDF-draft');

  assert.equal(compiler.getOutputPdfPath('drafttest', 'main.tex'), path.join(normalDir, 'main.pdf'));
  assert.equal(
    compiler.getOutputPdfPath('drafttest', 'main.tex', { draft: true }),
    path.join(draftDir, 'main.pdf'),
  );
});
