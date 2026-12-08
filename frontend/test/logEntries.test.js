/**
 * Which compile log entries are drawn. Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleLogEntries } from '../src/components/Preview/logEntries.js';

const warning = (n) => ({ type: 'warning', message: `w${n}` });
const error = (n) => ({ type: 'error', message: `e${n}` });

test('a short log is shown whole and in order', () => {
  const logs = [warning(1), error(1), warning(2)];
  assert.deepEqual(visibleLogEntries(logs, 300), { entries: logs, hidden: 0 });
  assert.deepEqual(visibleLogEntries(null), { entries: [], hidden: 0 });
});

test('thousands of warnings are cut to the limit', () => {
  const logs = Array.from({ length: 5000 }, (_, n) => warning(n));
  const { entries, hidden } = visibleLogEntries(logs, 300);
  assert.equal(entries.length, 300);
  assert.equal(hidden, 4700);
  assert.deepEqual(entries[0], warning(0));
  assert.deepEqual(entries[299], warning(299));
});

test('an error after thousands of warnings is still shown, in its place', () => {
  const logs = [...Array.from({ length: 5000 }, (_, n) => warning(n)), error(1), warning(5000), error(2)];
  const { entries, hidden } = visibleLogEntries(logs, 300);
  assert.equal(entries.length, 300);
  assert.equal(hidden, logs.length - 300);
  assert.deepEqual(entries.slice(-2), [error(1), error(2)]);
  assert.deepEqual(entries[0], warning(0));
});

test('more errors than the limit: the first ones are shown', () => {
  const logs = [warning(0), ...Array.from({ length: 400 }, (_, n) => error(n))];
  const { entries, hidden } = visibleLogEntries(logs, 300);
  assert.equal(entries.length, 300);
  assert.equal(hidden, 101);
  assert.ok(entries.every((entry) => entry.type === 'error'));
});
