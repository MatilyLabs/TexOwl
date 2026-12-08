/**
 * Links in the compiled PDF. Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { destinationHeight, linkAreas, safeExternalUrl } from '../src/components/Preview/pdfLinks.js';

test('only web and mail addresses are opened', () => {
  assert.equal(safeExternalUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(safeExternalUrl(' http://example.com '), 'http://example.com');
  assert.equal(safeExternalUrl('mailto:someone@example.com'), 'mailto:someone@example.com');
  for (const bad of ['javascript:alert(1)', 'file:///C:/Windows/system.ini', 'data:text/html,x', 'ftp://example.com', '//example.com', '', null, undefined, 42]) {
    assert.equal(safeExternalUrl(bad), null, String(bad));
  }
});

test('link areas come from Link annotations with a usable target', () => {
  const rect = [10, 20, 110, 32];
  const areas = linkAreas([
    { subtype: 'Link', rect, url: 'https://example.com' },
    { subtype: 'Link', rect, dest: 'section.2' },
    { subtype: 'Link', rect, dest: [{ num: 5, gen: 0 }, { name: 'XYZ' }, 72, 700, null] },
    { subtype: 'Link', rect, url: 'javascript:alert(1)' }, // no safe target
    { subtype: 'Link', rect, unsafeUrl: 'file:///etc/passwd' },
    { subtype: 'Link', rect: [1, 2, 3], dest: 'x' }, // broken rectangle
    { subtype: 'Link', rect: [1, 2, NaN, 4], dest: 'x' },
    { subtype: 'Text', rect, url: 'https://example.com' },
    null,
  ]);
  assert.deepEqual(areas, [
    { rect, url: 'https://example.com' },
    { rect, dest: 'section.2' },
    { rect, dest: [{ num: 5, gen: 0 }, { name: 'XYZ' }, 72, 700, null] },
  ]);
  assert.deepEqual(linkAreas(undefined), []);
});

test('a destination says how high on the page it points', () => {
  const page = { num: 5, gen: 0 };
  assert.equal(destinationHeight([page, { name: 'XYZ' }, 72, 700, null]), 700);
  assert.equal(destinationHeight([page, { name: 'XYZ' }, null, null, null]), null);
  assert.equal(destinationHeight([page, { name: 'FitH' }, 650]), 650);
  assert.equal(destinationHeight([page, { name: 'FitBH' }, 640]), 640);
  assert.equal(destinationHeight([page, { name: 'FitR' }, 10, 20, 300, 400]), 400);
  assert.equal(destinationHeight([page, { name: 'Fit' }]), null);
  assert.equal(destinationHeight('section.2'), null);
  assert.equal(destinationHeight(null), null);
});
