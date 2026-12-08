/**
 * The name a rename in the file tree gives. Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { renameTarget } from '../src/components/Layout/renameTarget.js';

test('a file keeps its extension', () => {
  assert.equal(renameTarget('f', '.bib'), 'f.bib');
  assert.equal(renameTarget('my refs', '.bib'), 'my refs.bib');
  assert.equal(renameTarget('chapter.one', '.tex'), 'chapter.one.tex');
});

test('an extension that was typed too is not added twice', () => {
  assert.equal(renameTarget('f.bib', '.bib'), 'f.bib');
  assert.equal(renameTarget('f.BIB', '.bib'), 'f.bib');
  assert.equal(renameTarget('f.bib.bib', '.bib'), 'f.bib.bib');
  // Only the extension itself: it is taken as the name, as before.
  assert.equal(renameTarget('.bib', '.bib'), '.bib.bib');
});

test('dots and spaces at the end of the typed name are dropped', () => {
  assert.equal(renameTarget('f.', '.bib'), 'f.bib');
  assert.equal(renameTarget('f...', '.bib'), 'f.bib');
  assert.equal(renameTarget('f. .', '.bib'), 'f.bib');
  assert.equal(renameTarget('f.bib.', '.bib'), 'f.bib');
  assert.equal(renameTarget('f..bib', '.bib'), 'f.bib');
  assert.equal(renameTarget('f. .bib', '.bib'), 'f.bib');
});

test('a folder or a file without an extension gets the typed name', () => {
  assert.equal(renameTarget('images'), 'images');
  assert.equal(renameTarget('images.', ''), 'images');
  assert.equal(renameTarget('v1.2', ''), 'v1.2');
  assert.equal(renameTarget('.latexmkrc', ''), '.latexmkrc');
});

test('a name with nothing left is refused', () => {
  for (const typed of ['', null, undefined, '.', '...', '. .', ' ']) {
    assert.equal(renameTarget(typed, '.bib'), '', JSON.stringify(typed));
    assert.equal(renameTarget(typed, ''), '', JSON.stringify(typed));
  }
});
