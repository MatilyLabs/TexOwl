import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPILES_BEFORE_ASKING, HIDE_FOR_MS, SHARE_URL, hideShareBanner, noteBannerShown, noteGoodCompile, noteShared,
  shareTargets, shouldAskToShare,
} from '../src/components/Dashboard/shareState.js';

function memoryStore() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) };
}

test('asks only after enough good compiles', () => {
  const store = memoryStore();
  for (let i = 0; i < COMPILES_BEFORE_ASKING - 1; i++) noteGoodCompile(store);
  assert.equal(shouldAskToShare(store), false);
  noteGoodCompile(store);
  assert.equal(shouldAskToShare(store), true);
});

test('closing hides it for 60 days', () => {
  const store = memoryStore();
  for (let i = 0; i < COMPILES_BEFORE_ASKING; i++) noteGoodCompile(store);
  const now = 1_000_000;
  hideShareBanner(store, now);
  assert.equal(shouldAskToShare(store, now + HIDE_FOR_MS - 1), false);
  assert.equal(shouldAskToShare(store, now + HIDE_FOR_MS), true);
});

test('shows once a day', () => {
  const store = memoryStore();
  for (let i = 0; i < COMPILES_BEFORE_ASKING; i++) noteGoodCompile(store);
  const morning = new Date(2027, 0, 10, 9, 0).getTime();
  assert.equal(shouldAskToShare(store, morning), true);
  noteBannerShown(store, morning);
  assert.equal(shouldAskToShare(store, new Date(2027, 0, 10, 22, 0).getTime()), false);
  assert.equal(shouldAskToShare(store, new Date(2027, 0, 11, 8, 0).getTime()), true);
});

test('never asks again after sharing', () => {
  const store = memoryStore();
  for (let i = 0; i < 50; i++) noteGoodCompile(store);
  noteShared(store);
  assert.equal(shouldAskToShare(store), false);
});

test('works without storage', () => {
  assert.equal(shouldAskToShare(null), false);
  assert.doesNotThrow(() => noteGoodCompile(null));
});

test('share links carry only the site address and the message', () => {
  const targets = shareTargets();
  assert.deepEqual(targets.map((t) => t.key), ['whatsapp', 'linkedin', 'x', 'facebook', 'email']);
  for (const t of targets) {
    assert.match(t.href, /^(https:\/\/|mailto:)/);
    assert.ok(t.href.includes(encodeURIComponent(SHARE_URL)), t.key);
  }
});
