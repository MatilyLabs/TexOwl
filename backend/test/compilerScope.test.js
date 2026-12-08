import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data-scope-test');
process.env.DATA_DIR = testDir;

let compiler;
const projectId = 'scope-test-project';

before(async () => {
  fs.rmSync(testDir, { recursive: true, force: true });
  compiler = await import('../src/services/compiler.js');

  const projectDir = path.join(testDir, 'projects', projectId);
  fs.mkdirSync(path.join(projectDir, 'chapters'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'parts'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'sections'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'main.tex'), String.raw`\documentclass{book}
\input{include-list}
\begin{document}
\input{include-list}
\input{parts/methodology}
\end{document}
`);
  fs.writeFileSync(path.join(projectDir, 'include-list.tex'), String.raw`
% \include{chapters/ignored}
\include{chapters/introduction}
\include{chapters/literature-review}
\begin{verbatim}
\include{chapters/ignored}
\end{verbatim}
`);
  fs.writeFileSync(path.join(projectDir, 'chapters', 'introduction.tex'), String.raw`\chapter{Introduction}
\input{sections/background}
`);
  fs.writeFileSync(path.join(projectDir, 'chapters', 'literature-review.tex'), String.raw`\chapter{Literature Review}
`);
  fs.writeFileSync(path.join(projectDir, 'sections', 'background.tex'), 'Background');
  fs.writeFileSync(path.join(projectDir, 'parts', 'methodology.tex'), String.raw`\chapter{Methodology}
\input{sections/method-details}
`);
  fs.writeFileSync(path.join(projectDir, 'sections', 'method-details.tex'), 'Method details');
});

after(() => {
  fs.rmSync(testDir, { recursive: true, force: true });
});

test('discovers include and structural body-input scopes with their descendants', () => {
  const result = compiler.discoverCompileScopes(projectId, 'main.tex');

  assert.equal(result.supported, true);
  assert.deepEqual(result.scopes.map((scope) => scope.path), [
    'chapters/introduction.tex',
    'chapters/literature-review.tex',
    'parts/methodology.tex',
  ]);
  assert.deepEqual(result.scopes.map((scope) => scope.kind), ['include', 'include', 'input']);
  assert.equal(result.scopes[0].label, 'Introduction');
  assert.deepEqual(result.scopes[0].files, [
    'chapters/introduction.tex',
    'sections/background.tex',
  ]);
  assert.deepEqual(result.scopes[2].files, [
    'parts/methodology.tex',
    'sections/method-details.tex',
  ]);
});

test('discovers a sibling input beside a nested main document', () => {
  const nestedProjectId = 'nested-input-scope-project';
  const paperDir = path.join(testDir, 'projects', nestedProjectId, 'paper');
  fs.mkdirSync(paperDir, { recursive: true });
  fs.writeFileSync(path.join(paperDir, 'Main.tex'), String.raw`\documentclass{article}
\begin{document}
\input{Introduction}
\end{document}
`);
  fs.writeFileSync(path.join(paperDir, 'Introduction.tex'), '\\section{Introduction}\nBody\n');

  const result = compiler.discoverCompileScopes(nestedProjectId, 'paper/Main.tex');

  assert.equal(result.supported, true);
  assert.deepEqual(result.scopes.map(({ path: scopePath, kind }) => ({ path: scopePath, kind })), [
    { path: 'paper/Introduction.tex', kind: 'input' },
  ]);
});

test('scoped source injects includeonly after documentclass and can combine draft graphics', () => {
  const source = '\\documentclass[12pt]{book}\n\\usepackage{graphicx}\n\\begin{document}Body\\end{document}\n';
  const generated = compiler.createScopedSource(source, 'chapters/literature-review', { draft: true });

  assert.ok(generated.startsWith('\\PassOptionsToPackage{draft}{graphicx}\\documentclass[12pt]{book}'));
  assert.ok(generated.includes('\\documentclass[12pt]{book}\\includeonly{chapters/literature-review}\n\\usepackage'));
  // Nothing is added on a line of its own: errors keep their line numbers.
  assert.equal(generated.split('\n').length, source.split('\n').length);
  assert.ok(generated.endsWith('\\begin{document}Body\\end{document}\n'));
});

test('scoped injection keeps the correct source position after leading comments', () => {
  const source = '% a long commented \\documentclass{wrong}\n% second comment\n\\documentclass{report}\n\\begin{document}Body\\end{document}\n';
  const generated = compiler.createScopedSource(source, 'parts/results');

  assert.ok(generated.startsWith('% a long commented \\documentclass{wrong}\n% second comment\n'));
  assert.ok(generated.includes('\\documentclass{report}\\includeonly{parts/results}\n\\begin{document}'));
  assert.equal(generated.split('\n').length, source.split('\n').length);
});

test('input-scoped source keeps preamble/shared inputs and masks structural siblings', () => {
  const source = String.raw`\documentclass{report}
\input{settings}
\begin{document}
\input{chapters/introduction}
\input{shared/table-fragment}
\input{chapters/results}
\end{document}
`;
  const generated = compiler.createScopedSource(source, {
    kind: 'input',
    inputToken: 'chapters/introduction',
    inputTokens: ['chapters/introduction', 'chapters/results'],
  });

  assert.ok(generated.includes('\\input{settings}'));
  assert.ok(generated.includes('\\input{chapters/introduction}'));
  assert.ok(generated.includes('\\input{shared/table-fragment}'));
  assert.ok(!generated.includes('\\input{chapters/results}'));
  assert.equal(generated.split('\n').length, source.split('\n').length);
});

test('a part leaves out the other kind of part too (\\include and \\input mixed)', () => {
  const source = String.raw`\documentclass{report}
\begin{document}
\include{chap/one}
\include{chap/two}
\input{sec/three}
\end{document}
`;
  const inputTokens = ['sec/three'];
  const inputOnly = compiler.createScopedSource(source, { kind: 'input', inputToken: 'sec/three', inputTokens });
  assert.ok(inputOnly.includes('\\includeonly{}'), 'the \\include parts are left out');
  assert.ok(inputOnly.includes('\\input{sec/three}'));

  const includeOnly = compiler.createScopedSource(source, { kind: 'include', includeToken: 'chap/one', inputTokens });
  assert.ok(includeOnly.includes('\\includeonly{chap/one}'));
  assert.ok(!includeOnly.includes('\\input{sec/three}'), 'the \\input part is left out');
  assert.equal(includeOnly.split('\n').length, source.split('\n').length);
  assert.equal(inputOnly.split('\n').length, source.split('\n').length);
});

test('each scope and graphics mode has independent output state', () => {
  const full = compiler.getCompileOutputDir(projectId);
  const fullDraft = compiler.getCompileOutputDir(projectId, { draft: true });
  const scoped = compiler.getCompileOutputDir(projectId, { scope: 'chapters/introduction.tex' });
  const scopedDraft = compiler.getCompileOutputDir(projectId, {
    scope: 'chapters/introduction.tex',
    draft: true,
  });

  assert.equal(full, path.join(testDir, 'builds', projectId));
  assert.equal(fullDraft, path.join(full, 'draft'));
  assert.notEqual(scoped, scopedDraft);
  assert.ok(scoped.startsWith(path.join(full, 'scopes')));
  assert.ok(scopedDraft.startsWith(path.join(full, 'scopes')));
});

test('unknown scopes are rejected before a compiler process can start', async () => {
  const result = await compiler.compileProject(projectId, 'main.tex', 'pdflatex', {
    scope: 'chapters/not-in-main.tex',
  });

  assert.equal(result.success, false);
  assert.match(result.log, /not a safe \\include or structural \\input target/);
});
