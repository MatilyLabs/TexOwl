/**
 * The cursor position shown in the status bar. Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { createCursorStore, describeCursor } from '../src/components/Layout/cursorStore.js';

const doc = 'first\nsecond line\nthird';

test('lines and columns count from 1', () => {
  assert.deepEqual(describeCursor(EditorState.create({ doc })), { line: 1, col: 1, selected: 0 });
  const state = EditorState.create({ doc, selection: { anchor: 6 + 4 } });
  assert.deepEqual(describeCursor(state), { line: 2, col: 5, selected: 0 });
});

test('the selection length does not depend on the direction of the selection', () => {
  const forward = EditorState.create({ doc, selection: { anchor: 0, head: 5 } });
  const backward = EditorState.create({ doc, selection: { anchor: 5, head: 0 } });
  assert.equal(describeCursor(forward).selected, 5);
  assert.deepEqual(describeCursor(backward), { line: 1, col: 1, selected: 5 });
});

test('the store tells listeners only when the position changed', () => {
  const store = createCursorStore();
  let calls = 0;
  const stop = store.subscribe(() => { calls += 1; });
  store.set({ line: 1, col: 2, selected: 0 });
  store.set({ line: 1, col: 2, selected: 0 });
  assert.equal(calls, 1);
  store.set({ line: 1, col: 3, selected: 0 });
  assert.equal(calls, 2);
  store.set(null);
  assert.equal(store.get(), null);
  stop();
  store.set({ line: 4, col: 1, selected: 0 });
  assert.equal(calls, 3);
});
