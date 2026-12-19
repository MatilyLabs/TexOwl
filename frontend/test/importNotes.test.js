import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeSkipped, skipKind, skipText } from '../src/components/Projects/importNotes.js';

const MB = 1024 * 1024;

test('a file left out for its size says so, and does not talk about file types', () => {
  const note = describeSkipped([{ path: 'figs/fig15.eps', reason: 'larger than 10 MB', kind: 'size', bytes: 14 * MB, limit: 10 * MB }]);
  assert.equal(note.title, '1 file was left out');
  assert.equal(note.notes.length, 1);
  assert.match(note.notes[0], /^Too large/);
  assert.doesNotMatch(note.notes.join(' '), /convert|svg/i);
  assert.equal(note.items[0].text, 'Too large. This file is 14 MB, the limit is 10 MB.');
});

test('a file of an unsupported type is told about its type', () => {
  const note = describeSkipped([{ path: 'figs/logo.svg', reason: 'file type not supported', kind: 'type' }]);
  assert.match(note.notes[0], /convert it \(for example \.svg to \.pdf\)/);
  assert.equal(note.items[0].text, 'Type not supported (.svg)');
});

test('each reason gets its own note, and only the reasons that occur', () => {
  const note = describeSkipped([
    { path: 'a.eps', reason: 'larger than 10 MB', kind: 'size', bytes: 20 * MB, limit: 10 * MB },
    { path: 'b.svg', reason: 'file type not supported', kind: 'type' },
    { path: 'c.png', reason: 'The file contents do not match the .png extension.', kind: 'other' },
  ]);
  assert.equal(note.title, '3 files were left out');
  assert.equal(note.notes.length, 3);
  assert.equal(note.items[2].text, 'The file contents do not match the .png extension.');
  assert.equal(describeSkipped([{ path: 'x.pdf', reason: 'duplicate name', kind: 'other' }]).notes.length, 1);
});

test('answers without a kind are read from the reason', () => {
  assert.equal(skipKind({ path: 'a.eps', reason: 'larger than 10 MB' }), 'size');
  assert.equal(skipKind({ path: 'a.svg', reason: 'file type not supported' }), 'type');
  assert.equal(skipKind({ path: 'a.tex', reason: 'password-protected' }), 'other');
  assert.equal(skipText({ path: 'a.tex', reason: 'password-protected' }), 'Password-protected');
});
