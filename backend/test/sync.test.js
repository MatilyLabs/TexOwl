/**
 * Unit tests for cloud folder helpers.   node --test test/sync.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectCloudFolders, providerFor } from '../src/services/cloudFolders.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-sync-unit-'));
const { folderNameFor } = await import('../src/services/syncService.js');

test('folderNameFor makes names valid on every OS', () => {
  assert.equal(folderNameFor('Thesis 2026'), 'Thesis 2026');
  assert.equal(folderNameFor('Thesis: Final / v2'), 'Thesis Final v2');
  assert.equal(folderNameFor('a<b>c|d?e*f"g\\h'), 'a b c d e f g h');
  assert.equal(folderNameFor('ends with dots...'), 'ends with dots');
  assert.equal(folderNameFor('CON'), 'CON project');
  assert.equal(folderNameFor('   '), 'Project');
  assert.equal(folderNameFor('.hidden'), 'Project .hidden');
  assert.equal(folderNameFor('x'.repeat(200)).length, 80);
});

test('detectCloudFolders finds provider folders that exist', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'texowl-home-'));
  try {
    fs.mkdirSync(path.join(home, 'OneDrive - Uni'));
    fs.mkdirSync(path.join(home, 'Dropbox'));
    fs.mkdirSync(path.join(home, 'Documents'));
    const found = detectCloudFolders({
      platform: 'linux',
      env: { OneDriveCommercial: path.join(home, 'OneDrive - Uni') },
      home,
    });
    const ids = found.map((f) => f.id);
    assert.deepEqual(ids, ['onedrive-business', 'dropbox', 'local']);
    assert.equal(found[0].suggested, path.join(home, 'OneDrive - Uni', 'TexOwl'));
    assert.equal(providerFor(path.join(home, 'Dropbox', 'TexOwl'), found).name, 'Dropbox');
    assert.equal(providerFor(path.join(home, 'elsewhere'), found).id, 'folder');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
