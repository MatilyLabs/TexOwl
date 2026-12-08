import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// \include{chapters/intro} makes TeX write <outdir>/chapters/intro.aux, and TeX
// never creates that folder itself. Without it the build stops with
// "I can't write on file chapters/intro.aux".
const testDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data-folders-test');
process.env.DATA_DIR = testDir;

let compiler;
const projectId = 'folders-test-project';
const projectDir = path.join(testDir, 'projects', projectId);

const hasLatexmk = (() => {
  try { execFileSync('latexmk', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true });
  compiler = await import('../src/services/compiler.js');
  fs.mkdirSync(path.join(projectDir, 'chapters', 'appendix'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'main.tex'),
    '\\documentclass{report}\n\\begin{document}\n\\include{chapters/intro}\n\\include{chapters/appendix/a}\n\\end{document}\n');
  fs.writeFileSync(path.join(projectDir, 'chapters', 'intro.tex'), '\\chapter{Intro}\\label{ch:intro}Hello.\n');
  fs.writeFileSync(path.join(projectDir, 'chapters', 'appendix', 'a.tex'), '\\chapter{Appendix}See Chapter~\\ref{ch:intro}.\n');

  const plotDir = path.join(testDir, 'projects', 'csv-test-project');
  fs.mkdirSync(path.join(plotDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(plotDir, 'data', 'results.csv'), 'x,y\n0,0\n1,1\n2,4\n3,9\n');
  fs.writeFileSync(path.join(plotDir, 'main.tex'), [
    '\\documentclass{article}', '\\usepackage{pgfplots}', '\\pgfplotsset{compat=1.18}', '\\begin{document}',
    '\\begin{tikzpicture}\\begin{axis}\\addplot table[col sep=comma] {data/results.csv};\\end{axis}\\end{tikzpicture}',
    '\\end{document}', '',
  ].join('\n'));
});

after(() => fs.rmSync(testDir, { recursive: true, force: true }));

test('mirrorSourceFolders recreates sub-folders, skipping hidden ones', () => {
  const out = path.join(testDir, 'mirror-out');
  compiler.mirrorSourceFolders(projectDir, out);
  assert.ok(fs.statSync(path.join(out, 'chapters')).isDirectory());
  assert.ok(fs.statSync(path.join(out, 'chapters', 'appendix')).isDirectory());
  assert.equal(fs.existsSync(path.join(out, '.git')), false);
  // Folders only: no source file is copied into the build.
  assert.equal(fs.existsSync(path.join(out, 'chapters', 'intro.tex')), false);
});

test('a document that \\include-s files from sub-folders compiles', { skip: !hasLatexmk && 'latexmk not installed' }, async () => {
  const result = await compiler.compileProject(projectId, 'main.tex', 'pdflatex', { clean: true });
  assert.equal(result.success, true, result.log);
  assert.ok(fs.existsSync(compiler.getOutputPdfPath(projectId)));
});

test('a pgfplots table read from a project .csv compiles', { skip: !hasLatexmk && 'latexmk not installed' }, async () => {
  const result = await compiler.compileProject('csv-test-project', 'main.tex', 'pdflatex', { clean: true });
  assert.equal(result.success, true, result.log);
});
