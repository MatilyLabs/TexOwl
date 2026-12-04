import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanCompletionIndex } from '../src/services/completionIndex.js';

test('indexes project symbols and completable file paths without returning source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-completions-'));
  try {
    fs.mkdirSync(path.join(root, 'chapters'));
    fs.mkdirSync(path.join(root, 'figures'));
    fs.writeFileSync(path.join(root, 'main.tex'), String.raw`
      \label{sec:intro}
      % \label{ignored:comment}
      \newcommand{\samplemean}[1]{#1}
      \newenvironment{result}{}{}
      \newtheorem{lemma}{Lemma}
    `);
    fs.writeFileSync(path.join(root, 'chapters', 'methods.tex'), '\\label{sec:methods}');
    fs.writeFileSync(path.join(root, 'references.bib'), '@article{smith2026, title={Example}}\n@string{journal={J}}');
    fs.writeFileSync(path.join(root, 'figures', 'plot.png'), 'not read by the indexer');

    const index = scanCompletionIndex(root);

    assert.deepEqual(index.labels.map((item) => item.name), ['sec:intro', 'sec:methods']);
    assert.deepEqual(index.citations.map((item) => item.name), ['smith2026']);
    assert.deepEqual(index.commands.map((item) => item.name), ['\\samplemean']);
    assert.deepEqual(index.environments.map((item) => item.name), ['lemma', 'result']);
    assert.deepEqual(index.files.tex, ['chapters/methods.tex', 'main.tex']);
    assert.deepEqual(index.files.graphics, ['figures/plot.png']);
    assert.deepEqual(index.files.bibliography, ['references.bib']);
    assert.equal(JSON.stringify(index).includes('Example'), false);
    assert.equal(index.stats.truncated, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
