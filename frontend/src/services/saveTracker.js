/**
 * Tracks every edit of a project until the disk has it.
 *
 * One rule: an edit is forgotten only when the server confirms it was
 * written, or when the user (or the app, on their behalf) drops it: the file
 * was deleted, "load their version" was chosen, the project is gone. Nothing
 * else removes it: not a failed request, not leaving the page, not a reply
 * that never comes.
 *
 * There is one record per file: its newest text that is not on disk yet, and
 * what is happening to it (see STATE). The module has no React and no DOM, so
 * it is tested on its own (frontend/test/saveTracker.test.js): every save
 * bug found so far is a test there. Add a test before changing behaviour.
 */

export const STATE = Object.freeze({
  WAITING: 'waiting', // typed; the autosave delay is running
  SENDING: 'sending', // a request is on its way
  FAILED: 'failed', // the last request failed; it is retried
  CONFLICT: 'conflict', // the file changed elsewhere; the user is asked
  REFUSED: 'refused', // the server will never accept it (too large...)
  CHECKING: 'checking', // kept by an earlier window; compared with the disk
});

const AUTOSAVE_DELAY_MS = 1500;
const REPLY_TIMEOUT_MS = 10_000;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30_000;

/** A real project file path (not the text "null" a missing file turns into). */
export const isFilePath = (path) => typeof path === 'string' && path !== '' && path !== 'null' && path !== 'undefined';

// A request the server understood and will refuse again however often it is
// sent. 404 (file or project gone), 408, 409 (conflict), 410 (the project's
// folder is missing; it may come back) and 429 are not final.
const isFinalRefusal = (status) => status >= 400 && status < 500 && ![404, 408, 409, 410, 429].includes(status);

/**
 * Edits kept in the browser for one project, shared by its windows:
 * { [path]: { content, baseVersion } }.
 */
export function createUnsavedStorage(projectId, store = globalThis.localStorage) {
  const key = `texowl-unsaved:${projectId}`;
  return {
    read() {
      try {
        const value = JSON.parse(store.getItem(key) || '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
        return Object.fromEntries(Object.entries(value).filter(
          ([path, entry]) => isFilePath(path) && typeof entry?.content === 'string',
        ));
      } catch {
        return {};
      }
    },
    write(entries) {
      const paths = Object.keys(entries);
      try {
        if (paths.length > 0) store.setItem(key, JSON.stringify(entries));
        else store.removeItem(key);
        return;
      } catch { /* storage full or blocked: the edits stay tracked in memory */ }
      // What was stored before is older text. It must not stay: the next
      // window would take it for the newest and write it over the file.
      try { store.removeItem(key); } catch { return; }
      // Keep what fits, the smallest files first.
      const fitting = {};
      paths.sort((a, b) => entries[a].content.length - entries[b].content.length);
      for (const path of paths) {
        try {
          store.setItem(key, JSON.stringify({ ...fitting, [path]: entries[path] }));
          fitting[path] = entries[path];
        } catch { break; }
      }
    },
  };
}

/**
 * @param {object} options
 * @param {(request: {path, content, baseVersion, seq, force, overVersion}, how: {http?: boolean, keepalive?: boolean}) => Promise<object>} options.transport
 *   Sends one save. Resolves to { type: 'saved', version, socket?, generation? },
 *   { type: 'conflict', reason, version }, { type: 'stale', generation } or
 *   { type: 'failed', status?, message? }.
 * @param {(path: string) => Promise<{found: boolean, content?: string, version?: string}>} [options.readFile]
 *   Reads a file from disk (used to check edits kept by an earlier window).
 * @param {{read: () => object, write: (entries: object) => void}} [options.storage]
 */
export function createSaveTracker({
  transport,
  readFile,
  storage,
  onStatus,
  onSaved,
  onConflict,
  onRefused,
  onStale,
  onNotFound,
  timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
}) {
  const entries = new Map(); // path -> { content, seq, state, ... }
  const versions = new Map(); // path -> version of the file this window last loaded or saved
  const requests = new Map(); // request id -> { path, seq, timer, timedOut, finish }
  const active = new Set(); // promises of requests on their way
  const told = new Set(); // paths whose refusal the user was told about
  let owned = new Set(); // paths this window keeps in storage
  let debounce = { path: null, timer: null };
  const retry = { timer: null, delay: RETRY_MIN_MS };
  let editSeq = 0;
  let requestId = 0;
  let lastProblem = null;
  let detached = false; // the editor closed this project; no more retries or callbacks
  let dead = false; // the project is gone

  const notify = (callback, payload) => {
    if (detached || dead || !callback) return;
    try { callback(payload); } catch (error) { console.error('[saves]', error); }
  };

  // Storage mirrors the edits that are known to be at risk: failed and
  // refused ones, ones waiting for the user's decision, and everything at
  // the moment the page leaves. Other windows' entries are never touched.
  const persist = () => {
    if (!storage || dead) return;
    const keep = new Map();
    for (const [path, entry] of entries) {
      if (entry.kept || entry.problem || entry.state === STATE.FAILED || entry.state === STATE.CONFLICT) {
        keep.set(path, { content: entry.content, baseVersion: versions.get(path) ?? null });
      }
    }
    const all = storage.read();
    for (const path of owned) if (!keep.has(path)) delete all[path];
    owned = new Set();
    for (const [path, value] of keep) {
      all[path] = value;
      owned.add(path);
    }
    storage.write(all);
  };

  const updateStatus = () => {
    let problem = null;
    let anyFailed = false;
    // False when the only unsaved text is text the server will never accept:
    // it is marked as not saved, but nothing is sent until it changes.
    let retrying = false;
    for (const entry of entries.values()) {
      if (entry.problem && (!problem || entry.state !== STATE.REFUSED)) problem = entry.problem;
      if (entry.problem && entry.state !== STATE.REFUSED) retrying = true;
      if (entry.state === STATE.FAILED) anyFailed = true;
    }
    if (!problem) retry.delay = RETRY_MIN_MS;
    if (!anyFailed && retry.timer) {
      timers.clear(retry.timer);
      retry.timer = null;
    }
    const status = problem ? `${retrying}:${problem}` : null;
    if (status !== lastProblem) {
      lastProblem = status;
      notify(onStatus, { problem, retrying });
    }
  };

  const clearDebounce = (path) => {
    if (path !== undefined && debounce.path !== path) return;
    if (debounce.timer) timers.clear(debounce.timer);
    debounce = { path: null, timer: null };
  };

  const scheduleRetry = () => {
    if (retry.timer || detached || dead) return;
    retry.timer = timers.set(() => {
      retry.timer = null;
      retry.delay = Math.min(retry.delay * 2, RETRY_MAX_MS);
      retryNow();
    }, retry.delay);
  };

  // `version` is that of the file the user is asked about (null: it is
  // gone). "Keep my version" then replaces that file and no other: when it
  // changes again before the write, the server refuses and the user is
  // asked about the new change.
  //
  // Reason 'refused': text kept by an earlier window that can never be
  // written to this file (`message` says why). It is not in any editor, so
  // only the user can say what becomes of it: it is never dropped silently.
  const askAboutConflict = (path, entry, reason, version, message = null) => {
    clearDebounce(path);
    entry.state = STATE.CONFLICT;
    entry.reason = reason || 'changed';
    entry.refusal = message;
    entry.problem = null;
    entry.force = false; // an earlier answer was about an earlier change
    entry.over = version;
    notify(onConflict, { path, reason: entry.reason, restored: Boolean(entry.restored), message });
  };

  // The outcome of one request. Called when the reply arrives, and with a
  // failure when none arrives in time (a late reply is still applied).
  const settle = (id, outcome, { timedOut = false } = {}) => {
    const request = requests.get(id);
    if (!request) return outcome;
    timers.clear(request.timer);
    if (timedOut) request.timedOut = true;
    else requests.delete(id);
    if (dead) return outcome;

    const { path } = request; // follows renames
    const entry = entries.get(path);
    const isCurrent = Boolean(entry) && entry.seq === request.seq;
    let result = outcome;

    if (outcome.type === 'saved') {
      if (outcome.version) versions.set(path, outcome.version);
      told.delete(path);
      if (isCurrent) entries.delete(path);
      else if (entry) {
        // Older text landed; the newer text is still tracked.
        if (entry.state !== STATE.FAILED && entry.state !== STATE.REFUSED) entry.problem = null;
        entry.force = false;
      }
      persist();
      updateStatus();
      notify(onSaved, { path, socket: Boolean(outcome.socket), generation: outcome.generation });
    } else if (outcome.type === 'conflict') {
      if (entry && entry.state !== STATE.CONFLICT) askAboutConflict(path, entry, outcome.reason, outcome.version);
      persist();
      updateStatus();
    } else if (outcome.type === 'stale') {
      // The socket refused the save: it was sent for another generation of
      // the project (a history restore elsewhere, or the server restarted
      // and counts from zero again). That says nothing about this text, so
      // it goes out again over HTTP, where the file's version decides: it is
      // written when the file is as this window knows it, and the user is
      // asked when it is not.
      notify(onStale, { generation: outcome.generation });
      if (isCurrent && entry.state === STATE.SENDING) result = send(path, entry, { http: true });
    } else if (isCurrent && entry.state === STATE.SENDING) {
      // "Keep my version" stays in force for the retries only when it
      // names the file it replaces (the server then refuses it over any
      // other). Without that it covered this one write.
      if (entry.over === undefined) entry.force = false;
      if (isFinalRefusal(outcome.status)) {
        result = { ...outcome, refused: true };
        if (entry.restored && !entry.shown && entry.content === entry.keptContent) {
          // Kept by an earlier window, not in the editor now, and impossible
          // to save here: the user decides.
          askAboutConflict(path, entry, 'refused', null, outcome.message || 'TexOwl cannot save this file.');
        } else {
          // Not saved, and said so: the badge stays and leaving the page
          // asks first, for as long as this text is in the editor.
          entry.state = STATE.REFUSED;
          entry.problem = outcome.message || 'TexOwl cannot save this file.';
          entry.refusedLength = outcome.status === 413 ? entry.content.length : null;
          if (!told.has(path)) {
            told.add(path);
            notify(onRefused, { path, status: outcome.status, message: outcome.message });
          }
        }
      } else {
        entry.state = STATE.FAILED;
        entry.problem = outcome.message || 'TexOwl could not write the file.';
        scheduleRetry();
        if (outcome.status === 404) notify(onNotFound);
      }
      persist();
      updateStatus();
    }
    return result;
  };

  const send = (path, entry, { http = false, keepalive = false } = {}) => {
    clearDebounce(path);
    entry.state = STATE.SENDING;
    const id = ++requestId;
    // Ends with the reply, or with a failure when none comes in time, so
    // nothing that waits for a save can wait for ever.
    let finish;
    const promise = new Promise((resolve) => { finish = resolve; });
    const request = {
      path,
      seq: entry.seq,
      finish,
      timer: timers.set(
        () => finish(settle(id, { type: 'failed', message: 'TexOwl did not confirm the save.' }, { timedOut: true })),
        REPLY_TIMEOUT_MS,
      ),
    };
    requests.set(id, request);
    entry.pending = promise;
    Promise.resolve()
      .then(() => transport({
        path,
        content: entry.content,
        baseVersion: versions.get(path) ?? undefined,
        seq: id,
        force: entry.force || undefined,
        overVersion: entry.force ? entry.over : undefined,
      }, { http, keepalive }))
      .catch((error) => ({ type: 'failed', message: error?.message }))
      // The request's path may have followed a rename meanwhile.
      .then((outcome) => finish(settle(id, outcome || { type: 'failed' })));
    active.add(promise);
    promise.then(() => active.delete(promise));
    return promise;
  };

  const sendable = (entry) => entry.state === STATE.WAITING || entry.state === STATE.FAILED;

  function flush(path, how = {}) {
    if (path === undefined) {
      return Promise.all([...entries.entries()]
        .filter(([, entry]) => entry.state === STATE.WAITING)
        .map(([waitingPath, entry]) => send(waitingPath, entry, how)));
    }
    const entry = entries.get(path);
    if (!entry || !sendable(entry)) return Promise.resolve(null);
    return send(path, entry, how);
  }

  function retryNow() {
    if (detached || dead) return;
    for (const [path, entry] of entries) {
      if (entry.state === STATE.FAILED) send(path, entry, { http: true });
    }
  }

  // The newest text of `path`, replacing what was tracked for it.
  const track = (path, content) => {
    const previous = entries.get(path);
    const entry = {
      content,
      seq: ++editSeq,
      state: STATE.WAITING,
      // A file whose saves are failing stays marked until one lands.
      problem: previous?.problem || null,
      kept: previous?.kept || false,
      // "Keep my version" holds for text typed since, as long as it names
      // the file it replaces; it ends when a save lands.
      force: Boolean(previous?.force) && previous.over !== undefined,
      over: previous?.over,
    };
    entries.set(path, entry);
    return entry;
  };

  // Text held back rather than sent: the user is being asked about a
  // conflict, an earlier window's edit is still being checked, or the server
  // already refused text of this size.
  const heldBack = (previous, content) => {
    if (!previous) return false;
    if (previous.state === STATE.CONFLICT || previous.state === STATE.CHECKING) return true;
    return previous.state === STATE.REFUSED && previous.refusedLength != null
      && content.length >= previous.refusedLength;
  };

  /** The user typed: `content` is now the text of `path`. */
  function edit(path, content) {
    if (dead || detached || !isFilePath(path)) return;
    const previous = entries.get(path);
    if (heldBack(previous, content)) {
      previous.content = content;
      previous.seq = ++editSeq;
      return;
    }
    track(path, content);
    // One autosave delay at a time: text of a file being left goes out now.
    if (debounce.path && debounce.path !== path) flush(debounce.path);
    clearDebounce();
    const waiting = { path, timer: null }; // `path` follows a rename
    waiting.timer = timers.set(() => flush(waiting.path), AUTOSAVE_DELAY_MS);
    debounce = waiting;
  }

  /**
   * Save what is tracked for `path` now, over HTTP, and report what happened
   * (Ctrl+S). A failure stays tracked and is retried.
   *
   * It takes no text on purpose: edit() is the only way text comes in, so a
   * caller holding an older copy of the document can never replace newer
   * text with it.
   */
  function saveNow(path) {
    if (dead || detached || !isFilePath(path)) return Promise.resolve({ type: 'none' });
    const entry = entries.get(path);
    if (!entry) return Promise.resolve({ type: 'saved', unchanged: true }); // the disk has it
    if (entry.state === STATE.SENDING) return entry.pending;
    if (heldBack(entry, entry.content)) return Promise.resolve({ type: 'held', state: entry.state });
    return send(path, entry, { http: true });
  }

  /**
   * A file was read from disk. Returns the text the editor should show: the
   * tracked text when this window has newer text than the disk, else the
   * disk text. The file's version only moves forward when nothing is
   * unsaved, so text typed on top of an unsaved edit keeps that edit's
   * base, and a change made elsewhere meanwhile is still noticed.
   */
  function load(path, version, diskContent) {
    const entry = entries.get(path);
    if (!entry) {
      versions.set(path, version ?? undefined);
      return diskContent;
    }
    if (entry.content !== diskContent) {
      entry.shown = true; // the editor has it: the user sees what is unsaved
      return entry.content;
    }
    // The disk already has this text.
    if (entry.state !== STATE.SENDING && entry.state !== STATE.CONFLICT) {
      clearDebounce(path);
      entries.delete(path);
      told.delete(path);
      persist();
      updateStatus();
    }
    versions.set(path, version ?? undefined);
    return diskContent;
  }

  /** Files were renamed or moved: everything tracked follows. */
  function rename(mapPath) {
    const rekey = (map) => {
      const moved = [...map.entries()].map(([path, value]) => [mapPath(path), value]);
      map.clear();
      for (const [path, value] of moved) map.set(path, value);
    };
    rekey(entries);
    rekey(versions);
    for (const path of [...told]) {
      told.delete(path);
      told.add(mapPath(path));
    }
    for (const request of requests.values()) request.path = mapPath(request.path);
    if (debounce.path) debounce.path = mapPath(debounce.path);
    persist();
  }

  /** Files were deleted (or their edits given up): forget what is tracked. */
  function drop(gone) {
    for (const path of [...entries.keys()]) {
      if (!gone(path)) continue;
      clearDebounce(path);
      entries.delete(path);
      versions.delete(path);
      told.delete(path);
    }
    persist();
    updateStatus();
  }

  /**
   * The user replaced the project's files (history restore, sync import):
   * text typed on top of the old ones and not sent yet no longer applies.
   * `replaced` names the files that were replaced (all of them when left
   * out); text typed in any other file is kept.
   */
  function dropWaiting(replaced = () => true) {
    for (const [path, entry] of [...entries]) {
      if (!replaced(path)) continue;
      if (entry.state !== STATE.WAITING && entry.state !== STATE.REFUSED) continue;
      clearDebounce(path);
      entries.delete(path);
    }
    persist();
    updateStatus();
  }

  /** Conflicts waiting for the user's answer. */
  const conflicts = () => [...entries.entries()]
    .filter(([, entry]) => entry.state === STATE.CONFLICT)
    .map(([path, entry]) => ({
      path, reason: entry.reason, restored: Boolean(entry.restored), message: entry.refusal || null,
    }));

  /** The text this window holds for `path` that is not on disk, or null. */
  const pendingText = (path) => entries.get(path)?.content ?? null;

  /** The user answered a conflict: 'mine' writes this window's text over the file, 'theirs' drops it. */
  function resolveConflict(path, choice) {
    const entry = entries.get(path);
    if (!entry || entry.state !== STATE.CONFLICT) return Promise.resolve(null);
    if (entry.reason === 'refused' && choice !== 'theirs') return Promise.resolve(null); // it cannot be written
    if (choice === 'theirs') {
      entries.delete(path);
      versions.delete(path);
      persist();
      updateStatus();
      return Promise.resolve(null);
    }
    entry.force = true;
    entry.restored = false;
    return send(path, entry, { http: true });
  }

  // An edit kept by an earlier window: is it on disk, safe to write, or has
  // the file changed since?
  async function check(path) {
    let disk = null;
    let timer;
    try {
      // A read that never answers must not hold the edit back for ever.
      disk = await Promise.race([
        readFile(path),
        new Promise((resolve) => { timer = timers.set(() => resolve(null), REPLY_TIMEOUT_MS); }),
      ]);
    } catch { /* the server is not reachable */ }
    timers.clear(timer);
    const entry = entries.get(path);
    if (dead || !entry || entry.state !== STATE.CHECKING) return;
    if (!disk) {
      // Let the normal retry send it; the server then decides about conflicts.
      entry.state = STATE.FAILED;
      entry.problem = 'TexOwl could not reach its local server.';
      scheduleRetry();
    } else if (disk.unreadable) {
      // The file is no longer text TexOwl can read or write (another
      // program saved it in another encoding).
      askAboutConflict(path, entry, 'refused', null, disk.message || 'TexOwl cannot save this file.');
    } else if (!disk.found) {
      askAboutConflict(path, entry, 'deleted', null);
    } else if (disk.content === entry.content) {
      entries.delete(path); // it did reach the disk
      versions.set(path, disk.version);
    } else if (disk.content === entry.keptContent || disk.version === versions.get(path)) {
      // The disk is as this edit expects (or holds the kept text and the
      // user typed more since): write it.
      versions.set(path, disk.version);
      send(path, entry, { http: true });
    } else {
      askAboutConflict(path, entry, 'changed', disk.version);
    }
    persist();
    updateStatus();
  }

  /**
   * Take over the edits an earlier window of this project kept in the
   * browser (reload, crash, server down while closing). Call once the
   * project is known to exist.
   */
  function restore() {
    if (!storage || !readFile || dead || detached) return Promise.resolve();
    const checks = [];
    for (const [path, value] of Object.entries(storage.read())) {
      if (entries.has(path)) continue;
      entries.set(path, {
        content: value.content,
        keptContent: value.content,
        seq: ++editSeq,
        state: STATE.CHECKING,
        restored: true,
        kept: true,
        problem: null,
        force: false,
      });
      versions.set(path, value.baseVersion ?? undefined);
      owned.add(path);
      checks.push(check(path));
    }
    return Promise.all(checks);
  }

  /**
   * The page may be going away (beforeunload, pagehide; often both, and the
   * user may still choose to stay). Everything not on disk is written to
   * storage and stays there until confirmed, and text not sent yet goes out
   * now. Nothing is forgotten here, so calling it again changes nothing.
   */
  function leave() {
    if (dead) return;
    for (const entry of entries.values()) entry.kept = true;
    persist();
    for (const [path, entry] of entries) {
      if (sendable(entry)) send(path, entry, { http: true, keepalive: true });
    }
  }

  /** True while the user should be asked before the page goes. */
  const hasProblem = () => [...entries.values()].some((entry) => entry.problem || entry.state === STATE.CONFLICT);

  /** Send what is waiting and wait, at most `maxMs`, for requests on their way. */
  async function whenSettled(maxMs = 4000) {
    flush(undefined, { http: true });
    if (active.size === 0) return;
    let timer;
    const timeout = new Promise((resolve) => { timer = timers.set(resolve, maxMs); });
    await Promise.race([Promise.allSettled([...active]), timeout]);
    timers.clear(timer);
  }

  /**
   * The editor closed this project (or switched to another). Unsaved text is
   * kept in storage and sent once more; replies still clear what they
   * confirm. There are no retries: the next window of the project takes over.
   */
  function detach() {
    if (dead || detached) return;
    for (const entry of entries.values()) entry.kept = true;
    persist();
    clearDebounce();
    if (retry.timer) timers.clear(retry.timer);
    retry.timer = null;
    for (const [path, entry] of entries) {
      if (sendable(entry)) send(path, entry, { http: true });
    }
    detached = true;
  }

  /** The project no longer exists: its edits have nowhere to go. */
  function abandon() {
    dead = true;
    clearDebounce();
    if (retry.timer) timers.clear(retry.timer);
    retry.timer = null;
    for (const request of requests.values()) {
      timers.clear(request.timer);
      request.finish({ type: 'none' });
    }
    requests.clear();
    entries.clear();
    owned = new Set();
    try { storage?.write({}); } catch { /* nothing to clear */ }
  }

  /** For tests and debugging: what is tracked for `path`. */
  const inspect = (path) => {
    const entry = entries.get(path);
    return entry ? { ...entry, baseVersion: versions.get(path) } : null;
  };

  return {
    edit,
    saveNow,
    flush,
    load,
    rename,
    drop,
    dropWaiting,
    conflicts,
    pendingText,
    resolveConflict,
    restore,
    retryNow,
    leave,
    hasProblem,
    whenSettled,
    detach,
    abandon,
    inspect,
  };
}
