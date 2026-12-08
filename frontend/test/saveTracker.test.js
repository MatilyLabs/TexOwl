/**
 * The save tracker's one rule: an edit is forgotten only when the disk has
 * it or the user dropped it. Each test below is a way that rule was (or
 * could be) broken; most were found by QA in the editor. Run with
 * `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveTracker, createUnsavedStorage, STATE } from '../src/services/saveTracker.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

function fakeClock() {
  let now = 0;
  let nextId = 0;
  const pending = new Map();
  return {
    set(fn, ms) { pending.set(++nextId, { fn, at: now + ms }); return nextId; },
    clear(id) { pending.delete(id); },
    /** Let `ms` pass, running the timers that fall due (and what they start). */
    async advance(ms) {
      const end = now + ms;
      await tick();
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at;
        pending.delete(due[0]);
        due[1].fn();
        await tick();
      }
      now = end;
      await tick();
    },
  };
}

const versionOf = (content) => `v:${content.length}:${content.slice(-12)}`;

/** A stand-in for the backend: files on "disk" and the same conflict rules. */
function fakeServer(files = {}) {
  const disk = new Map(Object.entries(files));
  const lastWriter = new Map();
  const server = {
    disk,
    down: false,
    locked: new Set(), // paths whose writes fail (file held by another program)
    status: new Map(), // path -> HTTP status to answer with
    stale: false, // the socket refuses saves: "sent for another generation of the project"
    hold: false, // keep requests unanswered until release()
    held: [],
    log: [],
    save(client, request) {
      server.log.push({ client, ...request });
      const { path, content, baseVersion, force, overVersion } = request;
      if (server.down) return { type: 'failed', message: 'TexOwl could not reach its local server.' };
      if (server.stale && !request.how?.http) return { type: 'stale', generation: 7 };
      if (server.status.has(path)) return { type: 'failed', status: server.status.get(path), message: `status ${server.status.get(path)}` };
      // As backend/src/services/fileVersions.js: a forced save replaces the
      // file version it names (overVersion; null: the file was gone).
      const expected = force ? overVersion : baseVersion;
      if (force ? overVersion !== undefined : baseVersion != null) {
        if (!disk.has(path)) {
          if (!(force && expected === null)) return { type: 'conflict', reason: 'deleted', version: null };
        } else {
          const current = versionOf(disk.get(path));
          const writer = lastWriter.get(path);
          const own = writer && writer.client === client && writer.version === current;
          if (current !== expected && disk.get(path) !== content && !own) return { type: 'conflict', reason: 'changed', version: current };
        }
      }
      if (server.locked.has(path)) return { type: 'failed', status: 500, message: 'Another program is holding the file.' };
      disk.set(path, content);
      lastWriter.set(path, { client, version: versionOf(content) });
      return { type: 'saved', version: versionOf(content) };
    },
    /** Something other than this editor changes a file. */
    changeElsewhere(path, content) { disk.set(path, content); lastWriter.delete(path); },
    release() {
      const held = server.held.splice(0);
      for (const answer of held) answer();
      return tick();
    },
  };
  return server;
}

function fakeStore() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

let clientCount = 0;
function open(server, { store = fakeStore(), clock = fakeClock(), project = 'p1', readFile = null } = {}) {
  const client = `client-${++clientCount}`;
  const events = [];
  const storage = createUnsavedStorage(project, store);
  const tracker = createSaveTracker({
    transport: (request, how) => new Promise((resolve) => {
      const answer = () => resolve(server.save(client, { ...request, how }));
      if (server.hold) server.held.push(answer);
      else answer();
    }),
    readFile: readFile || (async (path) => {
      if (server.down) throw new Error('unreachable');
      return server.disk.has(path)
        ? { found: true, content: server.disk.get(path), version: versionOf(server.disk.get(path)) }
        : { found: false };
    }),
    storage,
    timers: clock,
    // 'held': marked as not saved, but not retried (the server refuses it).
    onStatus: (status) => events.push(status.problem && !status.retrying
      ? ['status', status.problem, 'held']
      : ['status', status.problem]),
    onSaved: (info) => events.push(['saved', info.path]),
    onConflict: (info) => events.push(['conflict', info.path, info.reason, info.restored]),
    onRefused: (info) => events.push(['refused', info.path, info.status]),
    onStale: () => events.push(['stale']),
    onNotFound: () => events.push(['notFound']),
  });
  /** Open a file as the editor does. Returns the text the editor shows. */
  const openFile = (path) => tracker.load(path, versionOf(server.disk.get(path)), server.disk.get(path));
  return { tracker, storage, store, clock, events, client, openFile, kept: () => storage.read() };
}

const names = (events, kind) => events.filter(([k]) => k === kind);

test('an edit is saved after the autosave delay and then forgotten', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, kept, events } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'new');
  assert.equal(server.disk.get('main.tex'), 'old', 'not sent before the delay');
  await clock.advance(1500);
  assert.equal(server.disk.get('main.tex'), 'new');
  assert.equal(tracker.inspect('main.tex'), null);
  assert.deepEqual(kept(), {});
  assert.deepEqual(names(events, 'saved'), [['saved', 'main.tex']]);
});

test('a failed save is kept, retried, and cleared once it lands', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, kept, events } = open(server);
  openFile('main.tex');
  server.locked.add('main.tex');
  tracker.edit('main.tex', 'new');
  await clock.advance(1500);
  assert.equal(tracker.inspect('main.tex').state, STATE.FAILED);
  assert.equal(kept()['main.tex'].content, 'new', 'kept in the browser');
  assert.equal(tracker.hasProblem(), true);
  assert.equal(events.at(-1)[0], 'status');
  assert.match(events.at(-1)[1], /holding the file/);

  await clock.advance(2000); // first retry: still locked
  assert.equal(tracker.inspect('main.tex').state, STATE.FAILED);
  server.locked.clear();
  await clock.advance(4000); // second retry (backoff doubled)
  assert.equal(server.disk.get('main.tex'), 'new');
  assert.equal(tracker.inspect('main.tex'), null);
  assert.deepEqual(kept(), {});
  assert.equal(tracker.hasProblem(), false);
  assert.deepEqual(events.at(-2), ['status', null]);
});

test('a save that gets no reply is treated as failed, and a late reply still counts', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  server.hold = true;
  tracker.edit('main.tex', 'new');
  await clock.advance(1500);
  assert.equal(tracker.inspect('main.tex').state, STATE.SENDING);
  await clock.advance(10_000);
  assert.equal(tracker.inspect('main.tex').state, STATE.FAILED);
  server.hold = false;
  await server.release(); // the first request is answered after all
  assert.equal(server.disk.get('main.tex'), 'new');
  assert.equal(tracker.inspect('main.tex'), null);
});

test('leaving twice (beforeunload, then pagehide) keeps a just-typed edit when the save cannot go through', async () => {
  // QA: reload within the autosave delay while the file was locked lost the
  // edit, because the second "leaving" event erased what the first stored.
  const server = fakeServer({ 'main.tex': 'old' });
  const first = open(server);
  first.openFile('main.tex');
  server.locked.add('main.tex');
  first.tracker.edit('main.tex', 'typed just before reload');
  first.tracker.leave(); // beforeunload
  first.tracker.leave(); // pagehide
  await tick();
  assert.equal(first.kept()['main.tex'].content, 'typed just before reload');

  // The page is gone. The next window finds the edit and writes it.
  server.locked.clear();
  const next = open(server, { store: first.store });
  await next.tracker.restore();
  await tick();
  assert.equal(server.disk.get('main.tex'), 'typed just before reload');
  assert.deepEqual(next.kept(), {});
  assert.equal(names(next.events, 'conflict').length, 0);
});

test('leaving with the server down keeps the edit for the next window', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const first = open(server);
  first.openFile('main.tex');
  server.down = true;
  first.tracker.edit('main.tex', 'typed while down');
  first.tracker.leave();
  first.tracker.leave();
  await tick();
  server.down = false;
  const next = open(server, { store: first.store });
  assert.equal(next.openFile('main.tex'), 'old');
  await next.tracker.restore();
  await tick();
  assert.equal(server.disk.get('main.tex'), 'typed while down');
});

test('choosing "Stay" after the leave prompt still saves the edit', async () => {
  // QA: the leave handler dropped the pending edit and ignored the failed
  // request, so the text looked saved but never was.
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, kept } = open(server);
  openFile('main.tex');
  server.locked.add('main.tex');
  tracker.edit('main.tex', 'typed, then Stay');
  tracker.leave(); // beforeunload; the user then stays on the page
  await tick();
  assert.equal(tracker.inspect('main.tex').state, STATE.FAILED);
  assert.equal(tracker.hasProblem(), true, 'the "Not saved" badge shows');
  server.locked.clear();
  await clock.advance(2000);
  assert.equal(server.disk.get('main.tex'), 'typed, then Stay');
  assert.deepEqual(kept(), {});
});

test('a normal leave saves the edit and leaves nothing behind for the next window', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const first = open(server);
  first.openFile('main.tex');
  first.tracker.edit('main.tex', 'new');
  first.tracker.leave();
  first.tracker.leave();
  assert.equal(first.tracker.hasProblem(), false, 'no "leave page?" prompt');
  await tick();
  assert.equal(server.disk.get('main.tex'), 'new');
  // Even if the page died before the reply (storage still holds the text),
  // the next window sees it is on disk and asks nothing.
  first.store.setItem('texowl-unsaved:p1', JSON.stringify({ 'main.tex': { content: 'new', baseVersion: versionOf('old') } }));
  const next = open(server, { store: first.store });
  await next.tracker.restore();
  assert.deepEqual(next.kept(), {});
  assert.deepEqual(next.events, []);
  assert.equal(server.log.filter((entry) => entry.client === next.client).length, 0, 'nothing is written again');
});

test('a kept edit is not written over a file that changed since: the user is asked', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const first = open(server);
  first.openFile('main.tex');
  server.down = true;
  first.tracker.edit('main.tex', 'my edit');
  first.tracker.leave();
  await tick();
  server.down = false;
  server.changeElsewhere('main.tex', 'changed on another computer');

  const next = open(server, { store: first.store });
  await next.tracker.restore();
  assert.deepEqual(names(next.events, 'conflict'), [['conflict', 'main.tex', 'changed', true]]);
  assert.equal(server.disk.get('main.tex'), 'changed on another computer', 'nothing overwritten');
  assert.equal(next.openFile('main.tex'), 'my edit', 'the editor shows the kept text meanwhile');

  await next.tracker.resolveConflict('main.tex', 'theirs');
  assert.deepEqual(next.kept(), {});
  assert.equal(next.openFile('main.tex'), 'changed on another computer');
});

test('a kept edit of a file that was deleted asks instead of recreating it', async () => {
  const server = fakeServer({ 'main.tex': 'old', 'notes.tex': 'n' });
  const first = open(server);
  first.openFile('notes.tex');
  server.down = true;
  first.tracker.edit('notes.tex', 'more notes');
  first.tracker.leave();
  await tick();
  server.down = false;
  server.disk.delete('notes.tex');
  const next = open(server, { store: first.store });
  await next.tracker.restore();
  assert.deepEqual(names(next.events, 'conflict'), [['conflict', 'notes.tex', 'deleted', true]]);
  assert.equal(server.disk.has('notes.tex'), false);
  await next.tracker.resolveConflict('notes.tex', 'mine');
  assert.equal(server.disk.get('notes.tex'), 'more notes');
});

test('kept entries that are not real file paths are dropped; one that can never be saved is the user\'s to decide', async () => {
  // QA: a stored entry named "null" (and one for a blocked file type) left
  // "Not saved" and the leave prompt on for ever. Round 8: dropping real
  // text quietly lost it, so the user is asked once instead.
  const server = fakeServer({ 'main.tex': 'old', 'notes.exe': 'bin' });
  const store = fakeStore();
  store.setItem('texowl-unsaved:p1', JSON.stringify({
    null: { content: '', baseVersion: null },
    undefined: { content: 'x', baseVersion: null },
    'notes.exe': { content: 'x', baseVersion: versionOf('bin') },
    'broken.tex': { content: 42 },
  }));
  server.status.set('notes.exe', 400);
  const { tracker, events, kept, clock } = open(server, { store });
  await tracker.restore();
  await clock.advance(60_000);
  assert.equal(names(events, 'refused').length, 0, 'no "cannot be saved" alert about an edit that is in no editor');
  assert.deepEqual(server.log.map((entry) => entry.path), ['notes.exe'], 'tried once, never retried');
  assert.deepEqual(names(events, 'conflict'), [['conflict', 'notes.exe', 'refused', true]]);
  assert.deepEqual(Object.keys(kept()), ['notes.exe'], 'kept until the user answers');
  assert.equal(tracker.pendingText('notes.exe'), 'x');
  assert.equal(await tracker.resolveConflict('notes.exe', 'mine'), null, 'it cannot be written, whatever the answer');
  assert.equal(tracker.hasProblem(), true);
  await tracker.resolveConflict('notes.exe', 'theirs');
  assert.equal(tracker.hasProblem(), false);
  assert.deepEqual(kept(), {});
  await clock.advance(60_000);
  assert.equal(server.log.length, 1);
});

test('saving with no file open does nothing', async () => {
  const server = fakeServer({});
  const { tracker, clock, kept } = open(server);
  tracker.edit(null, 'x');
  tracker.edit('null', 'x');
  assert.deepEqual(await tracker.saveNow(null), { type: 'none' });
  await clock.advance(5000);
  assert.equal(server.log.length, 0);
  assert.deepEqual(kept(), {});
  assert.equal(tracker.hasProblem(), false);
});

test('reopening a file whose save failed shows the unsaved text, and later typing builds on it', async () => {
  // QA: the editor reloaded the old disk text; the retry then wrote the
  // hidden edit, and further typing silently overwrote it.
  const server = fakeServer({ 'main.tex': 'old', 'b.tex': 'b' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  server.locked.add('main.tex');
  tracker.edit('main.tex', 'old + IMPORTANT');
  await clock.advance(1500);
  openFile('b.tex');
  assert.equal(openFile('main.tex'), 'old + IMPORTANT');
  server.locked.clear();
  await clock.advance(2000);
  assert.equal(server.disk.get('main.tex'), 'old + IMPORTANT');
  tracker.edit('main.tex', 'old + IMPORTANT + LATER');
  await clock.advance(1500);
  assert.equal(server.disk.get('main.tex'), 'old + IMPORTANT + LATER');
  assert.equal(names(events, 'conflict').length, 0);
});

test('a file changed elsewhere while an edit is failing raises a conflict, not an overwrite', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events, kept } = open(server);
  openFile('main.tex');
  server.locked.add('main.tex');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  server.locked.clear();
  server.changeElsewhere('main.tex', 'theirs');
  // Reopening must not adopt the new disk version as the edit's base.
  assert.equal(openFile('main.tex'), 'mine');
  await clock.advance(2000);
  assert.deepEqual(names(events, 'conflict'), [['conflict', 'main.tex', 'changed', false]]);
  assert.equal(server.disk.get('main.tex'), 'theirs');
  assert.equal(kept()['main.tex'].content, 'mine', 'kept while the user decides');
});

test('reloading while the conflict question is open keeps the typed text', async () => {
  // QA: the conflict removed the edit from storage, so a reload lost it.
  const server = fakeServer({ 'main.tex': 'old' });
  const first = open(server);
  first.openFile('main.tex');
  server.changeElsewhere('main.tex', 'theirs');
  first.tracker.edit('main.tex', 'mine');
  await first.clock.advance(1500);
  assert.equal(first.tracker.conflicts().length, 1);
  first.tracker.edit('main.tex', 'mine, and more typed while asked');
  first.tracker.leave();
  first.tracker.leave();

  const next = open(server, { store: first.store });
  await next.tracker.restore();
  assert.deepEqual(names(next.events, 'conflict'), [['conflict', 'main.tex', 'changed', true]]);
  await next.tracker.resolveConflict('main.tex', 'mine');
  assert.equal(server.disk.get('main.tex'), 'mine, and more typed while asked');
  assert.deepEqual(next.kept(), {});
});

test('"Keep my version" forces the write; text typed while asked is included', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  server.changeElsewhere('main.tex', 'theirs');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  tracker.edit('main.tex', 'mine 2');
  await clock.advance(5000);
  assert.equal(server.disk.get('main.tex'), 'theirs', 'held back while the question is open');
  const outcome = await tracker.resolveConflict('main.tex', 'mine');
  assert.equal(outcome.type, 'saved');
  assert.equal(server.log.at(-1).force, true);
  assert.equal(server.disk.get('main.tex'), 'mine 2');
  tracker.edit('main.tex', 'mine 3');
  await clock.advance(1500);
  assert.equal(server.disk.get('main.tex'), 'mine 3');
});

test('a rename while a save is failing moves the edit; the old name is never written again', async () => {
  const server = fakeServer({ 'old.tex': 'text' });
  const { tracker, clock, openFile, kept } = open(server);
  openFile('old.tex');
  server.locked.add('old.tex');
  tracker.edit('old.tex', 'edited');
  await clock.advance(1500);
  // The user renames the file in the tree.
  server.disk.set('new.tex', server.disk.get('old.tex'));
  server.disk.delete('old.tex');
  tracker.rename((path) => (path === 'old.tex' ? 'new.tex' : path));
  assert.deepEqual(Object.keys(kept()), ['new.tex']);
  await clock.advance(2000);
  assert.equal(server.disk.get('new.tex'), 'edited');
  assert.equal(server.disk.has('old.tex'), false);
});

test('a reply that arrives after a rename is applied to the new name', async () => {
  const server = fakeServer({ 'old.tex': 'text' });
  const { tracker, clock, openFile } = open(server);
  openFile('old.tex');
  server.hold = true;
  tracker.edit('old.tex', 'edited');
  await clock.advance(1500);
  tracker.rename((path) => (path === 'old.tex' ? 'new.tex' : path));
  server.hold = false;
  await server.release();
  assert.equal(tracker.inspect('new.tex'), null, 'confirmed under the new name');
  assert.equal(tracker.inspect('old.tex'), null);
});

test('deleting a file forgets its unsaved edit', async () => {
  const server = fakeServer({ 'a.tex': 'a' });
  const { tracker, clock, openFile, kept } = open(server);
  openFile('a.tex');
  server.locked.add('a.tex');
  tracker.edit('a.tex', 'edited');
  await clock.advance(1500);
  server.disk.delete('a.tex');
  tracker.drop((path) => path === 'a.tex');
  await clock.advance(60_000);
  assert.equal(server.disk.has('a.tex'), false, 'not recreated');
  assert.deepEqual(kept(), {});
  assert.equal(tracker.hasProblem(), false);
});

test('two windows of one project never erase each other\'s kept edits', async () => {
  // QA: a save in window B wiped window A's entry from the shared storage.
  const server = fakeServer({ 'main.tex': 'm', 'b.tex': 'b' });
  const store = fakeStore();
  const a = open(server, { store });
  const b = open(server, { store });
  a.openFile('main.tex');
  b.openFile('b.tex');
  server.locked.add('main.tex');
  a.tracker.edit('main.tex', 'A kept');
  await a.clock.advance(1500);
  b.tracker.edit('b.tex', 'B saved');
  await b.clock.advance(1500);
  b.tracker.leave();
  b.tracker.detach();
  await tick();
  assert.equal(server.disk.get('b.tex'), 'B saved');
  assert.equal(a.kept()['main.tex'].content, 'A kept');
  server.locked.clear();
  await a.clock.advance(2000);
  assert.equal(server.disk.get('main.tex'), 'A kept');
  assert.deepEqual(a.kept(), {});
});

test('newer text typed while an older save is on its way is not forgotten when that save lands', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  server.hold = true;
  tracker.edit('main.tex', 'one');
  await clock.advance(1500);
  tracker.edit('main.tex', 'one two');
  server.hold = false;
  await server.release();
  assert.equal(server.disk.get('main.tex'), 'one');
  assert.equal(tracker.inspect('main.tex').content, 'one two');
  await clock.advance(1500);
  assert.equal(server.disk.get('main.tex'), 'one two');
});

test('switching files sends the text of the file being left at once', async () => {
  const server = fakeServer({ 'a.tex': 'a', 'b.tex': 'b' });
  const { tracker, openFile, clock } = open(server);
  openFile('a.tex');
  tracker.edit('a.tex', 'a edited');
  tracker.flush();
  openFile('b.tex');
  tracker.edit('b.tex', 'b edited');
  await tick();
  assert.equal(server.disk.get('a.tex'), 'a edited');
  await clock.advance(1500);
  assert.equal(server.disk.get('b.tex'), 'b edited');
});

test('a file the server refuses as too large is reported once and not sent again until shorter', async () => {
  const server = fakeServer({ 'big.tex': 'small' });
  const { tracker, clock, openFile, events, kept } = open(server);
  openFile('big.tex');
  server.status.set('big.tex', 413);
  tracker.edit('big.tex', 'x'.repeat(100));
  await clock.advance(1500);
  tracker.edit('big.tex', 'x'.repeat(101));
  await clock.advance(60_000);
  assert.deepEqual(names(events, 'refused'), [['refused', 'big.tex', 413]]);
  assert.equal(server.log.length, 1, 'not sent again while it is no shorter');
  assert.equal(tracker.hasProblem(), true, 'leaving the page asks first: this text is not on disk');
  assert.deepEqual(events.at(-1), ['status', 'status 413', 'held'], '"Not saved", without "retrying"');
  assert.deepEqual(Object.keys(kept()), ['big.tex'], 'kept in the browser: it is nowhere else');
  assert.equal(openFile('big.tex'), 'x'.repeat(101), 'the editor still shows the typed text');
  server.status.clear();
  tracker.edit('big.tex', 'shorter');
  await clock.advance(1500);
  assert.equal(server.disk.get('big.tex'), 'shorter');
  assert.equal(tracker.hasProblem(), false);
  assert.deepEqual(kept(), {});
  assert.deepEqual(names(events, 'status').at(-1), ['status', null], 'the mark goes when the text is saved');
});

test('a "not found" answer is reported so the editor can check whether the project is gone', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events, kept } = open(server);
  openFile('main.tex');
  server.status.set('main.tex', 404);
  tracker.edit('main.tex', 'new');
  await clock.advance(1500);
  assert.equal(names(events, 'notFound').length, 1);
  tracker.abandon(); // the project was deleted
  await clock.advance(120_000);
  assert.equal(server.log.length, 1, 'no more retries');
  assert.deepEqual(kept(), {});
});

test('closing the project sends unsaved text once and keeps what did not land', async () => {
  const server = fakeServer({ 'a.tex': 'a', 'b.tex': 'b' });
  const first = open(server);
  first.openFile('a.tex');
  first.tracker.edit('a.tex', 'a edited');
  first.tracker.flush();
  first.openFile('b.tex');
  server.locked.add('b.tex');
  first.tracker.edit('b.tex', 'b edited');
  first.tracker.detach();
  await first.clock.advance(120_000);
  assert.equal(server.disk.get('a.tex'), 'a edited');
  assert.deepEqual(Object.keys(first.kept()), ['b.tex']);
  assert.equal(server.log.filter((entry) => entry.path === 'b.tex').length, 1, 'no retries after closing');
  assert.equal(first.events.filter(([kind]) => kind === 'status').length, 0, 'no badge carried to the next project');

  server.locked.clear();
  const next = open(server, { store: first.store });
  await next.tracker.restore();
  await tick();
  assert.equal(server.disk.get('b.tex'), 'b edited');
  assert.deepEqual(next.kept(), {});
});

test('Ctrl+S reports the outcome and a failure stays tracked', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'saved now');
  assert.equal((await tracker.saveNow('main.tex')).type, 'saved');
  assert.equal(server.disk.get('main.tex'), 'saved now');
  server.locked.add('main.tex');
  tracker.edit('main.tex', 'again');
  const failed = await tracker.saveNow('main.tex');
  assert.equal(failed.type, 'failed');
  server.locked.clear();
  await clock.advance(2000);
  assert.equal(server.disk.get('main.tex'), 'again');
});

test('a history restore drops typed text that was not sent', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'typed before restore');
  tracker.dropWaiting();
  await clock.advance(5000);
  assert.equal(server.disk.get('main.tex'), 'old');
  assert.equal(tracker.inspect('main.tex'), null);
});

test('waiting for saves before a rename sends pending text and returns when it landed', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, openFile } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'typed just before rename');
  await tracker.whenSettled(4000);
  assert.equal(server.disk.get('main.tex'), 'typed just before rename');
});

// --- Found by the independent review of the tracker and its wiring ---------

test('saving now sends the tracked text: a caller with an older copy cannot replace newer text', async () => {
  // The auto-compile timer used to hand over the text of an older render.
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, kept } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'abc');
  await clock.advance(1500);
  assert.equal(server.disk.get('main.tex'), 'abc');
  tracker.edit('main.tex', 'abcdef');
  assert.equal(tracker.saveNow.length, 1, 'saveNow takes a path and no text');
  assert.equal((await tracker.saveNow('main.tex')).type, 'saved');
  assert.equal(server.disk.get('main.tex'), 'abcdef');
  assert.equal(tracker.inspect('main.tex'), null);
  assert.deepEqual(kept(), {});
});

test('saving now while the conflict question is open leaves the held text alone', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'abc');
  await clock.advance(1500);
  server.changeElsewhere('main.tex', 'theirs');
  tracker.edit('main.tex', 'abc + typed after');
  await clock.advance(1500);
  assert.equal(tracker.conflicts().length, 1);
  assert.deepEqual(await tracker.saveNow('main.tex'), { type: 'held', state: STATE.CONFLICT });
  assert.equal(server.disk.get('main.tex'), 'theirs');
  await tracker.resolveConflict('main.tex', 'mine');
  assert.equal(server.disk.get('main.tex'), 'abc + typed after');
});

test('saving now with nothing unsaved writes nothing (a restored file is not overwritten)', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'abc');
  await clock.advance(1500);
  server.changeElsewhere('main.tex', 'restored from history');
  tracker.dropWaiting();
  assert.equal(openFile('main.tex'), 'restored from history');
  const requests = server.log.length;
  assert.deepEqual(await tracker.saveNow('main.tex'), { type: 'saved', unchanged: true });
  assert.equal(server.log.length, requests);
  assert.equal(server.disk.get('main.tex'), 'restored from history');
});

test('saving now while the same text is on its way waits for that request instead of sending it twice', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, openFile } = open(server);
  openFile('main.tex');
  server.hold = true;
  tracker.edit('main.tex', 'typed');
  tracker.flush();
  const saving = tracker.saveNow('main.tex');
  await tick();
  assert.equal(server.log.length, 0);
  assert.equal(server.held.length, 1);
  server.hold = false;
  await server.release();
  assert.equal((await saving).type, 'saved');
  assert.equal(server.log.length, 1);
});

test('text typed just before a rename is autosaved under the new name', async () => {
  const server = fakeServer({ 'old.tex': 'text' });
  const { tracker, clock, openFile, kept } = open(server);
  openFile('old.tex');
  await tracker.whenSettled(4000); // the sidebar waits for saves, then asks the server to rename
  tracker.edit('old.tex', 'text + typed while the rename was on its way');
  server.disk.set('new.tex', server.disk.get('old.tex'));
  server.disk.delete('old.tex');
  tracker.rename((path) => (path === 'old.tex' ? 'new.tex' : path));
  await clock.advance(1500);
  assert.equal(server.disk.get('new.tex'), 'text + typed while the rename was on its way');
  assert.equal(server.disk.has('old.tex'), false);
  assert.equal(tracker.inspect('new.tex'), null);
  assert.deepEqual(kept(), {});
});

test('"Keep my version" covers one write: after it fails, a later change elsewhere is asked about again', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  server.changeElsewhere('main.tex', 'theirs 1');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  assert.equal(tracker.conflicts().length, 1);
  server.locked.add('main.tex'); // the other program still holds the file
  assert.equal((await tracker.resolveConflict('main.tex', 'mine')).type, 'failed');
  server.changeElsewhere('main.tex', 'theirs 2'); // a change the user has not seen
  server.locked.clear();
  await clock.advance(2000); // the retry
  assert.equal(names(events, 'conflict').length, 2);
  assert.equal(server.disk.get('main.tex'), 'theirs 2');
  assert.equal(tracker.inspect('main.tex').content, 'mine');
});

test('text typed after "Keep my version" does not overwrite a later change elsewhere', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  server.changeElsewhere('main.tex', 'theirs 1');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  server.locked.add('main.tex');
  await tracker.resolveConflict('main.tex', 'mine');
  server.changeElsewhere('main.tex', 'theirs 2');
  server.locked.clear();
  tracker.edit('main.tex', 'mine, more');
  await clock.advance(5000);
  assert.equal(names(events, 'conflict').length, 2);
  assert.equal(server.disk.get('main.tex'), 'theirs 2');
});

test('a save the socket refuses as "stale" is not forgotten: it is sent again and lands', async () => {
  // The backend restarted (its generations start from zero again), or the
  // generation in this window is not this project's yet.
  const server = fakeServer({ 'a.tex': 'a', 'b.tex': 'b' });
  const { tracker, clock, openFile, events, kept } = open(server);
  openFile('a.tex');
  openFile('b.tex');
  server.stale = true;
  tracker.edit('b.tex', 'b typed');
  tracker.edit('a.tex', 'a typed'); // leaving b.tex sends it
  await clock.advance(1500);
  tracker.edit('a.tex', 'a typed, and more');
  await clock.advance(1500);
  assert.equal(names(events, 'stale').length, 3);
  assert.equal(server.disk.get('b.tex'), 'b typed');
  assert.equal(server.disk.get('a.tex'), 'a typed, and more');
  assert.equal(tracker.inspect('a.tex'), null);
  assert.equal(tracker.inspect('b.tex'), null);
  assert.deepEqual(kept(), {});
});

test('a "stale" save of a file that really changed (history restore elsewhere) asks the user', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  tracker.edit('main.tex', 'typed in this window');
  server.changeElsewhere('main.tex', 'restored in another window');
  server.stale = true;
  await clock.advance(1500);
  assert.deepEqual(names(events, 'conflict'), [['conflict', 'main.tex', 'changed', false]]);
  assert.equal(server.disk.get('main.tex'), 'restored in another window');
  assert.equal(tracker.inspect('main.tex').content, 'typed in this window');
});

test('waiting for a save ends when the reply does not come', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  server.hold = true; // a request that is never answered
  tracker.edit('main.tex', 'new');
  let outcome = null;
  tracker.saveNow('main.tex').then((result) => { outcome = result; });
  await clock.advance(9000);
  assert.equal(outcome, null);
  await clock.advance(1000);
  assert.equal(outcome?.type, 'failed');
  assert.equal(tracker.inspect('main.tex').content, 'new'); // still tracked and retried
  server.hold = false;
  await server.release(); // the late reply still counts
  assert.equal(server.disk.get('main.tex'), 'new');
});

test('a project that is gone ends the wait for its saves', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, openFile } = open(server);
  openFile('main.tex');
  server.hold = true;
  tracker.edit('main.tex', 'new');
  const saving = tracker.saveNow('main.tex');
  await tick();
  tracker.abandon();
  assert.deepEqual(await saving, { type: 'none' });
});

test('a kept edit the user typed on top of is reported, not dropped, when the server refuses it', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const first = open(server);
  first.openFile('main.tex');
  server.down = true;
  first.tracker.edit('main.tex', 'kept edit');
  first.tracker.leave();
  await tick();
  server.down = false;
  server.hold = true; // the write that follows the check is slow
  const next = open(server, { store: first.store });
  const restoring = next.tracker.restore();
  assert.equal(next.openFile('main.tex'), 'kept edit');
  next.tracker.edit('main.tex', 'kept edit + typed in the new window');
  await tick();
  server.status.set('main.tex', 413);
  server.hold = false;
  await server.release();
  await restoring;
  await next.clock.advance(60_000);
  assert.deepEqual(names(next.events, 'refused'), [['refused', 'main.tex', 413]]);
  assert.equal(next.tracker.inspect('main.tex').content, 'kept edit + typed in the new window');
});

test('"Keep my version" does not replace a change made while its write is on the way', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  server.changeElsewhere('main.tex', 'theirs 1');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  server.hold = true; // the write is slow
  const keeping = tracker.resolveConflict('main.tex', 'mine');
  await tick();
  server.changeElsewhere('main.tex', 'theirs 2'); // before the write arrives
  server.hold = false;
  await server.release();
  assert.equal((await keeping).type, 'conflict');
  assert.equal(server.disk.get('main.tex'), 'theirs 2');
  assert.equal(names(events, 'conflict').length, 2);
  // Asked again, about "theirs 2" this time.
  assert.equal((await tracker.resolveConflict('main.tex', 'mine')).type, 'saved');
  assert.equal(server.disk.get('main.tex'), 'mine');
});

test('"Keep my version" of a deleted file does not replace a file that came back meanwhile', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  server.disk.delete('main.tex');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  assert.deepEqual(names(events, 'conflict'), [['conflict', 'main.tex', 'deleted', false]]);
  server.changeElsewhere('main.tex', 'theirs');
  assert.equal((await tracker.resolveConflict('main.tex', 'mine')).type, 'conflict');
  assert.equal(server.disk.get('main.tex'), 'theirs');
  assert.equal(tracker.conflicts()[0].reason, 'changed');
});

test('"Keep my version" whose write fails is retried without asking again while the file stays the same', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events } = open(server);
  openFile('main.tex');
  server.changeElsewhere('main.tex', 'theirs');
  tracker.edit('main.tex', 'mine');
  await clock.advance(1500);
  server.locked.add('main.tex');
  assert.equal((await tracker.resolveConflict('main.tex', 'mine')).type, 'failed');
  tracker.edit('main.tex', 'mine, more'); // typed while it is retried
  await clock.advance(1500);
  server.locked.clear();
  await clock.advance(4000);
  assert.equal(names(events, 'conflict').length, 1);
  assert.equal(server.disk.get('main.tex'), 'mine, more');
  assert.equal(tracker.inspect('main.tex'), null);
});

test('restoring one file from History keeps text typed in the other files', async () => {
  const server = fakeServer({ 'main.tex': 'main', 'other.tex': 'other' });
  const { tracker, clock, openFile } = open(server);
  openFile('main.tex');
  openFile('other.tex');
  tracker.edit('other.tex', 'typed in other, then restored away');
  tracker.edit('main.tex', 'typed in main during the restore');
  server.changeElsewhere('other.tex', 'other, restored');
  tracker.dropWaiting((path) => path === 'other.tex');
  await clock.advance(1500);
  assert.equal(server.disk.get('other.tex'), 'other, restored');
  assert.equal(server.disk.get('main.tex'), 'typed in main during the restore');
  assert.equal(tracker.inspect('main.tex'), null);
});

test('a project whose folder is missing keeps the text and retries (it is not a final refusal)', async () => {
  const server = fakeServer({ 'main.tex': 'old' });
  const { tracker, clock, openFile, events, kept } = open(server);
  openFile('main.tex');
  server.status.set('main.tex', 410);
  tracker.edit('main.tex', 'typed while the folder was away');
  await clock.advance(1500);
  assert.equal(names(events, 'refused').length, 0);
  assert.equal(tracker.inspect('main.tex').state, STATE.FAILED);
  assert.deepEqual(names(events, 'status').at(-1), ['status', 'status 410']);
  assert.equal(kept()['main.tex'].content, 'typed while the folder was away');
  server.status.clear(); // the folder is back
  await clock.advance(4000);
  assert.equal(server.disk.get('main.tex'), 'typed while the folder was away');
  assert.deepEqual(kept(), {});
});

test('when the browser storage is full, an older kept copy does not stay behind', async () => {
  const server = fakeServer({ 'main.tex': 'old', 'big.tex': 'old' });
  const store = fakeStore();
  const first = open(server, { store });
  first.openFile('main.tex');
  first.openFile('big.tex');
  server.down = true;
  first.tracker.edit('main.tex', 'first text');
  await first.clock.advance(1500);
  assert.equal(first.kept()['main.tex'].content, 'first text');

  // From now on the storage takes no more than a few characters.
  const setItem = store.setItem;
  store.setItem = (key, value) => {
    if (String(value).length > 120) throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  first.tracker.edit('main.tex', 'second text');
  first.tracker.edit('big.tex', 'x'.repeat(500));
  await first.clock.advance(1500);
  assert.equal(first.kept()['main.tex'].content, 'second text', 'what fits is kept, and it is the newest text');
  assert.equal(first.kept()['big.tex'], undefined);

  first.tracker.edit('main.tex', 'y'.repeat(500));
  await first.clock.advance(1500);
  assert.deepEqual(first.kept(), {}, 'nothing fits: nothing older is left to come back');
});

test('refused text survives leaving the project inside the app, and comes back in the editor', async () => {
  // QA round 8: over the size limit, then the logo or Back: nothing asked,
  // nothing kept, the text gone.
  const server = fakeServer({ 'big.tex': 'small', 'other.tex': 'o' });
  const store = fakeStore();
  const first = open(server, { store });
  first.openFile('big.tex');
  server.status.set('big.tex', 413);
  first.tracker.edit('big.tex', 'x'.repeat(100));
  await first.clock.advance(1500);
  first.tracker.edit('big.tex', 'x'.repeat(120)); // typed on, not sent again
  first.tracker.detach();
  assert.equal(first.kept()['big.tex'].content, 'x'.repeat(120), 'the latest text is kept');

  // Back in the project with that file open: as before, in the editor.
  const next = open(server, { store });
  const restoring = next.tracker.restore();
  assert.equal(next.openFile('big.tex'), 'x'.repeat(120));
  await restoring;
  await next.clock.advance(60_000);
  assert.equal(names(next.events, 'conflict').length, 0, 'no question about text that is on screen');
  assert.deepEqual(names(next.events, 'refused'), [['refused', 'big.tex', 413]]);
  assert.equal(next.tracker.hasProblem(), true);
  assert.equal(server.disk.get('big.tex'), 'small');
});

test('refused text of a file that is not opened again is asked about, not dropped', async () => {
  const server = fakeServer({ 'big.tex': 'small', 'other.tex': 'o' });
  const store = fakeStore();
  const first = open(server, { store });
  first.openFile('big.tex');
  server.status.set('big.tex', 413);
  first.tracker.edit('big.tex', 'x'.repeat(100));
  await first.clock.advance(1500);
  first.tracker.detach();

  const next = open(server, { store });
  next.openFile('other.tex');
  await next.tracker.restore();
  await next.clock.advance(60_000);
  assert.deepEqual(names(next.events, 'conflict'), [['conflict', 'big.tex', 'refused', true]]);
  assert.equal(next.tracker.conflicts()[0].message, 'status 413');
  assert.equal(next.tracker.pendingText('big.tex'), 'x'.repeat(100));
  assert.equal(next.kept()['big.tex'].content, 'x'.repeat(100), 'still kept while the question is open');
});

test('kept text for a file that can no longer be read as text is asked about, not dropped', async () => {
  // QA round 8: the file was saved as Latin-1 by another program while the
  // server was down; the kept edit vanished without a word.
  const server = fakeServer({ 'sec.tex': 'old' });
  const store = fakeStore();
  store.setItem('texowl-unsaved:p1', JSON.stringify({
    'sec.tex': { content: 'old % KEPT', baseVersion: versionOf('old') },
  }));
  const { tracker, events, kept, clock } = open(server, {
    store,
    readFile: async () => ({ found: true, unreadable: true, message: 'Not UTF-8.' }),
  });
  await tracker.restore();
  await clock.advance(60_000);
  assert.deepEqual(names(events, 'conflict'), [['conflict', 'sec.tex', 'refused', true]]);
  assert.equal(tracker.conflicts()[0].message, 'Not UTF-8.');
  assert.equal(server.log.length, 0, 'nothing is sent to a file that cannot take it');
  assert.equal(kept()['sec.tex'].content, 'old % KEPT');
  assert.equal(server.disk.get('sec.tex'), 'old');
});
