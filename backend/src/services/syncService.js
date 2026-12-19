/**
 * Cloud folder sync.
 *
 * Every synced project gets a readable folder named after it inside the
 * chosen sync root (for example OneDrive/TexOwl/Thesis 2026/). The provider's
 * desktop app uploads it; TexOwl only reads and writes local files.
 *
 *   Thesis 2026/
 *     main.tex, chapters/, figures/ …   the project source
 *     main.pdf                          latest compiled PDF (optional)
 *     .texowl/project.json              which TexOwl project this folder is
 *     .texowl/history.bundle            full version history, one file
 *
 * The Git repository itself is never placed in the cloud folder: sync
 * clients corrupt live .git directories. One bundle file syncs safely.
 *
 * TexOwl is the source of truth. A per-project manifest records each file as
 * TexOwl last wrote it, so a file that differs from the manifest was changed
 * outside TexOwl (another computer, the cloud web UI). Such changes are never
 * overwritten: they wait in "pending" until the user imports them or keeps
 * the TexOwl version. Both choices are recoverable from project history.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import db from '../db/database.js';
import { dataDir, projectPath, hasCustomLocation, resolveInProject } from '../config/paths.js';
import {
  checkProjectCapacity, isIgnoredBuildArtifact, validateFileOnDisk, validateRelativePath,
} from '../security/filePolicy.js';
import {
  checkpointProject, getProjectHistoryState, historyEvents, writeHistoryBundle,
} from './historyService.js';
import { getOutputPdfPath } from './compiler.js';
import { providerFor } from './cloudFolders.js';
import { chooseMainFile } from './projectImport.js';

const META_DIR = '.texowl';
const SYNC_DELAY_MS = Math.max(500, Number(process.env.TEXOWL_SYNC_DELAY_MS) || 4000);

// ---------------------------------------------------------------------------
// Settings

const getSetting = (key, fallback = null) => {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
};
const setSetting = (key, value) => {
  if (value === null || value === undefined) db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
  else db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
};

export function getSyncSettings() {
  const root = getSetting('sync.root');
  return {
    root,
    provider: root ? providerFor(root) : null,
    newProjects: getSetting('sync.newProjects', '1') === '1',
    includePdf: getSetting('sync.includePdf', '1') === '1',
    includeHistory: getSetting('sync.includeHistory', '1') === '1',
  };
}

const FORBIDDEN_ROOTS = () => [
  dataDir,
  process.env.SystemRoot || 'C:\\Windows',
  process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
  '/bin', '/etc', '/usr', '/System', '/Library', '/var', '/private',
].filter(Boolean).map((p) => path.resolve(p).toLowerCase());

/** Check a folder the user chose. Returns the normalized path or throws. */
export function validateSyncRoot(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Choose a folder.');
  const raw = input.trim().replace(/^"(.*)"$/, '$1');
  if (!path.isAbsolute(raw)) throw new Error('Use a full folder path, for example C:\\Users\\you\\OneDrive\\TexOwl.');
  const root = path.resolve(raw);
  if (path.parse(root).root === root) throw new Error('Choose a folder, not the top of a drive.');
  if (root.length > 200) throw new Error('That path is too long.');
  const lower = root.toLowerCase();
  for (const bad of FORBIDDEN_ROOTS()) {
    if (lower === bad || lower.startsWith(bad + path.sep) || bad.startsWith(lower + path.sep)) {
      throw new Error('TexOwl cannot sync into a system folder or its own data folder.');
    }
  }
  fs.mkdirSync(root, { recursive: true });
  const probe = path.join(root, `.texowl-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'ok');
  } catch {
    throw new Error('TexOwl cannot write to that folder.');
  } finally {
    fs.rmSync(probe, { force: true });
  }
  return root;
}

export function updateSyncSettings({ root, newProjects, includePdf, includeHistory }) {
  if (root !== undefined) setSetting('sync.root', root === null ? null : validateSyncRoot(root));
  if (newProjects !== undefined) setSetting('sync.newProjects', newProjects ? '1' : '0');
  if (includePdf !== undefined) setSetting('sync.includePdf', includePdf ? '1' : '0');
  if (includeHistory !== undefined) setSetting('sync.includeHistory', includeHistory ? '1' : '0');
  if (root !== undefined) {
    // A new root: every project gets a fresh folder and manifest there
    db.prepare("UPDATE project_sync SET folder = NULL, manifest = '{}', outputs = '[]', history_head = NULL, last_error = NULL").run();
  }
  return getSyncSettings();
}

// ---------------------------------------------------------------------------
// Per-project state

function loadState(projectId) {
  const row = db.prepare('SELECT * FROM project_sync WHERE project_id = ?').get(projectId);
  const settings = getSyncSettings();
  return {
    enabled: row?.enabled === null || row?.enabled === undefined ? settings.newProjects : row.enabled === 1,
    folder: row?.folder || null,
    manifest: JSON.parse(row?.manifest || '{}'),
    outputs: JSON.parse(row?.outputs || '[]'),
    historyHead: row?.history_head || null,
    lastSyncedAt: row?.last_synced_at || null,
    lastError: row?.last_error || null,
  };
}

function saveState(projectId, s) {
  db.prepare(`INSERT INTO project_sync (project_id, enabled, folder, manifest, outputs, history_head, last_synced_at, last_error)
    VALUES (@id, @enabled, @folder, @manifest, @outputs, @head, @at, @err)
    ON CONFLICT(project_id) DO UPDATE SET enabled = excluded.enabled, folder = excluded.folder,
      manifest = excluded.manifest, outputs = excluded.outputs, history_head = excluded.history_head,
      last_synced_at = excluded.last_synced_at, last_error = excluded.last_error`).run({
    id: projectId,
    enabled: s.enabled ? 1 : 0,
    folder: s.folder,
    manifest: JSON.stringify(s.manifest),
    outputs: JSON.stringify(s.outputs),
    head: s.historyHead,
    at: s.lastSyncedAt,
    err: s.lastError,
  });
}

export function setProjectSyncEnabled(projectId, enabled) {
  const s = loadState(projectId);
  s.enabled = Boolean(enabled);
  saveState(projectId, s);
}

// ---------------------------------------------------------------------------
// Folder naming

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A folder name that is valid on Windows, macOS and Linux. */
export function folderNameFor(projectName) {
  let name = String(projectName || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim();
  if (!name || name.startsWith('.')) name = `Project ${name}`.trim();
  if (RESERVED.test(name)) name = `${name} project`;
  return name || 'Untitled project';
}

function readMarker(folder) {
  try { return JSON.parse(fs.readFileSync(path.join(folder, META_DIR, 'project.json'), 'utf8')); } catch { return null; }
}

function writeMarker(folder, project) {
  fs.mkdirSync(path.join(folder, META_DIR), { recursive: true });
  const marker = JSON.stringify({
    app: 'TexOwl',
    projectId: project.id,
    name: project.name,
    note: 'This folder is a synced copy of a TexOwl project. Edit it in TexOwl; changes made here are offered for import.',
  }, null, 2);
  const file = path.join(folder, META_DIR, 'project.json');
  let existing = null;
  try { existing = fs.readFileSync(file, 'utf8'); } catch { /* first sync */ }
  // An unchanged marker is not rewritten, so the cloud app has nothing to upload
  if (existing !== marker) atomicWrite(file, Buffer.from(marker));
  const readme = path.join(folder, META_DIR, 'README.txt');
  if (!fs.existsSync(readme)) {
    fs.writeFileSync(readme, [
      'TexOwl sync data',
      '',
      'project.json    tells TexOwl which project this folder belongs to.',
      'history.bundle  the project\'s complete version history. To restore it',
      '                anywhere:  git clone history.bundle restored-project',
      'replaced/       folder copies of files you chose to replace with the',
      '                TexOwl version, kept in case you need them.',
      '',
    ].join('\n'));
  }
}

const isEmptyDir = (dir) => {
  try { return fs.readdirSync(dir).length === 0; } catch { return true; }
};

/**
 * The project's folder inside root: reuse the known one (renaming it when the
 * project was renamed), find it by its marker if the user moved it, or
 * create a new one, never taking over a folder that belongs to someone else.
 */
function resolveFolder(project, state, root) {
  const desired = path.join(root, folderNameFor(project.name));
  const ours = (dir) => readMarker(dir)?.projectId === project.id;

  if (state.folder && fs.existsSync(state.folder) && ours(state.folder)) {
    if (path.resolve(state.folder).toLowerCase() !== desired.toLowerCase() && !fs.existsSync(desired)
      && path.dirname(state.folder).toLowerCase() === root.toLowerCase()) {
      try { fs.renameSync(state.folder, desired); return desired; } catch { /* in use: keep old name */ }
    }
    return state.folder;
  }
  // Moved or renamed by the user: look for our marker among the root's folders
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && ours(path.join(root, entry.name))) return path.join(root, entry.name);
    }
  } catch { /* root unreadable: handled by caller */ }

  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? desired : `${desired} (${n})`;
    if (!fs.existsSync(candidate) || ours(candidate) || isEmptyDir(candidate)) return candidate;
  }
  throw new Error('Could not find a free folder name.');
}

// ---------------------------------------------------------------------------
// File helpers

// Written or copied under a temporary name first, so a half-written file
// never takes the real name; the temporary file is removed if that fails.
function replaceThrough(dest, writePartial) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const partial = `${dest}.texowl-partial`;
  try {
    writePartial(partial);
    fs.renameSync(partial, dest);
  } catch (error) {
    try { fs.rmSync(partial, { force: true }); } catch { /* keep the original error */ }
    throw error;
  }
}

function atomicWrite(dest, buffer) {
  replaceThrough(dest, (partial) => fs.writeFileSync(partial, buffer));
}

/** A file copied on disk, never read into memory. */
function atomicCopy(source, dest) {
  replaceThrough(dest, (partial) => fs.copyFileSync(source, partial));
}

/** Move a folder file aside before TexOwl replaces or removes it. */
function stashFolderFile(folder, rel) {
  const from = path.join(folder, ...rel.split('/'));
  if (!fs.existsSync(from)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const to = path.join(folder, META_DIR, 'replaced', stamp, ...rel.split('/'));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

const HASH_WHOLE_BYTES = 64 * 1024 * 1024;
const HASH_CHUNK_BYTES = 1024 * 1024;

/** SHA-1 of a file. A large one is read in pieces, never held whole. */
function sha1File(file, size) {
  if (size <= HASH_WHOLE_BYTES) return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  const hash = crypto.createHash('sha1');
  const chunk = Buffer.alloc(HASH_CHUNK_BYTES);
  const fd = fs.openSync(file, 'r');
  try {
    for (let position = 0; ;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, position);
      if (n === 0) break;
      hash.update(chunk.subarray(0, n));
      position += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/** Project-style files below dir: relPath -> {abs, size, mtimeMs}. Skips links. */
function scan(dir, { skip = new Set() } = {}) {
  const out = new Map();
  const walk = (abs, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      const childAbs = path.join(abs, e.name);
      if (e.isSymbolicLink() || skip.has(childRel)) continue;
      if (e.isDirectory()) {
        if (validateRelativePath(childRel, { kind: 'folder' }).ok) walk(childAbs, childRel);
      } else if (e.isFile()) {
        if (!validateRelativePath(childRel).ok || isIgnoredBuildArtifact(childRel) || e.name.endsWith('.texowl-partial')) continue;
        const st = fs.statSync(childAbs);
        out.set(childRel, { abs: childAbs, size: st.size, mtimeMs: Math.floor(st.mtimeMs) });
      }
    }
  };
  walk(dir, '');
  return out;
}

const hashCache = new Map(); // abs -> {size, mtimeMs, hash}
function hashOf(entry) {
  const cached = hashCache.get(entry.abs);
  if (cached && cached.size === entry.size && cached.mtimeMs === entry.mtimeMs) return cached.hash;
  const hash = sha1File(entry.abs, entry.size);
  hashCache.set(entry.abs, { size: entry.size, mtimeMs: entry.mtimeMs, hash });
  return hash;
}

// ---------------------------------------------------------------------------
// Sync

const queues = new Map();
function enqueue(projectId, op) {
  const prev = queues.get(projectId) || Promise.resolve();
  const next = prev.catch(() => {}).then(op);
  queues.set(projectId, next);
  next.finally(() => { if (queues.get(projectId) === next) queues.delete(projectId); }).catch(() => {});
  return next;
}

const running = new Set();

function getProject(projectId) {
  return db.prepare('SELECT id, name, main_file FROM projects WHERE id = ?').get(projectId);
}

function statusOf(projectId, state, settings, pending = [], extra = {}) {
  return {
    configured: Boolean(settings.root),
    enabled: state.enabled,
    root: settings.root,
    provider: settings.provider,
    folder: state.folder,
    lastSyncedAt: state.lastSyncedAt,
    error: state.lastError,
    syncing: running.has(projectId),
    pending,
    ...extra,
  };
}

/**
 * Compare the project with its folder, and (unless dryRun) bring the folder
 * up to date. Changes made in the folder are reported, never overwritten.
 */
async function syncCore(projectId, { dryRun = false } = {}) {
  const settings = getSyncSettings();
  const project = getProject(projectId);
  if (!project) throw Object.assign(new Error('Project not found'), { status: 404 });
  const state = loadState(projectId);
  // Saved in a folder the user chose: the files already are there, so there
  // is no second copy to keep in sync.
  if (hasCustomLocation(projectId)) {
    return statusOf(projectId, { ...state, enabled: false }, settings, [], { ownFolder: true, location: projectPath(projectId) });
  }
  if (!settings.root || !state.enabled) return statusOf(projectId, state, settings);

  // Only real syncs count as "syncing"; a dry run is a quick read.
  if (!dryRun) running.add(projectId);
  try {
    if (!fs.existsSync(settings.root)) {
      throw new Error(`The sync folder ${settings.root} is missing. Is the drive connected?`);
    }
    const folder = dryRun ? (state.folder && fs.existsSync(state.folder) ? state.folder : null) : resolveFolder(project, state, settings.root);
    if (!folder) return statusOf(projectId, state, settings, [], { neverSynced: true });

    const outputs = new Set(state.outputs);
    const source = scan(projectPath(projectId));
    const target = scan(folder, { skip: outputs });
    const manifest = { ...state.manifest };
    const pending = [];
    const writes = [];
    const deletes = [];

    const targetUnchanged = (t, m) => m && (
      (t.size === m.size && t.mtimeMs === m.mtimeMs) || hashOf(t) === m.hash);

    for (const rel of new Set([...source.keys(), ...target.keys(), ...Object.keys(manifest)])) {
      const s = source.get(rel);
      const t = target.get(rel);
      const m = manifest[rel];
      if (s && !t) {
        if (!m) writes.push(rel); // new in TexOwl
        else if (hashOf(s) === m.hash) pending.push({ path: rel, change: 'deleted', conflict: false });
        else pending.push({ path: rel, change: 'deleted', conflict: true }); // deleted there, edited here
      } else if (s && t) {
        const hs = hashOf(s);
        if (hs === hashOf(t)) {
          manifest[rel] = { hash: hs, size: t.size, mtimeMs: t.mtimeMs };
        } else if (targetUnchanged(t, m)) {
          writes.push(rel); // edited in TexOwl
        } else {
          pending.push({ path: rel, change: 'modified', conflict: !m || hs !== m.hash });
        }
      } else if (!s && t) {
        if (m && targetUnchanged(t, m)) deletes.push(rel); // deleted in TexOwl
        else pending.push({ path: rel, change: m ? 'modified' : 'added', conflict: Boolean(m) });
      } else {
        delete manifest[rel]; // gone on both sides
      }
    }

    if (!dryRun) {
      fs.mkdirSync(folder, { recursive: true });
      writeMarker(folder, project);
      for (const rel of writes) {
        const s = source.get(rel);
        const dest = path.join(folder, ...rel.split('/'));
        // Hashed before the copy: if the file changes in between, the next
        // sync sees the difference and copies it again.
        const hash = hashOf(s);
        atomicCopy(s.abs, dest);
        const st = fs.statSync(dest);
        manifest[rel] = { hash, size: st.size, mtimeMs: Math.floor(st.mtimeMs) };
      }
      for (const rel of deletes) {
        fs.rmSync(path.join(folder, ...rel.split('/')), { force: true });
        delete manifest[rel];
      }
      // Remove folders that became empty because TexOwl deleted their files
      for (const rel of deletes) {
        let dir = path.dirname(path.join(folder, ...rel.split('/')));
        while (dir.length > folder.length && isEmptyDir(dir)) {
          fs.rmdirSync(dir);
          dir = path.dirname(dir);
        }
      }

      // Compiled PDF, named after the main file, unless the source has one
      const newOutputs = [];
      for (const old of outputs) {
        if (!settings.includePdf) fs.rmSync(path.join(folder, old), { force: true });
      }
      if (settings.includePdf) {
        const pdfName = `${path.basename(project.main_file || 'main.tex').replace(/\.[^.]+$/, '')}.pdf`;
        const built = getOutputPdfPath(projectId, project.main_file || 'main.tex');
        if (built && !source.has(pdfName)) {
          const dest = path.join(folder, pdfName);
          const src = fs.statSync(built);
          let current = null;
          try { current = fs.statSync(dest); } catch { /* none yet */ }
          if (!current || current.size !== src.size || current.mtimeMs < src.mtimeMs) atomicCopy(built, dest);
          newOutputs.push(pdfName);
        }
      }
      state.outputs = newOutputs;

      if (settings.includeHistory) {
        const bundle = path.join(folder, META_DIR, 'history.bundle');
        try {
          const { head } = await getProjectHistoryState(projectId);
          if (head !== state.historyHead || !fs.existsSync(bundle)) {
            state.historyHead = await writeHistoryBundle(projectId, bundle);
          }
        } catch (e) {
          console.error('[sync history]', e.message);
        }
      }

      state.folder = folder;
      state.manifest = manifest;
      state.lastSyncedAt = new Date().toISOString();
      state.lastError = null;
      saveState(projectId, state);
    }
    return statusOf(projectId, state, settings, pending);
  } catch (e) {
    if (!dryRun) {
      state.lastError = e.message;
      saveState(projectId, state);
    }
    return statusOf(projectId, state, settings, [], { error: e.message });
  } finally {
    if (!dryRun) running.delete(projectId);
  }
}

// Callers run syncs of one project one at a time (enqueue), so once a run
// returns nothing else is syncing it; the status built inside the run must
// not say otherwise.
async function syncInternal(projectId, options) {
  return { ...(await syncCore(projectId, options)), syncing: false };
}

export function syncProject(projectId) {
  return enqueue(projectId, () => syncInternal(projectId));
}

/** Current status, including changes made in the folder, without writing. */
export function inspectProject(projectId) {
  return enqueue(projectId, () => syncInternal(projectId, { dryRun: true }));
}

const timers = new Map();
export function scheduleProjectSync(projectId, delay = SYNC_DELAY_MS) {
  if (!getSetting('sync.root')) return;
  clearTimeout(timers.get(projectId));
  const t = setTimeout(() => {
    timers.delete(projectId);
    syncProject(projectId).catch((e) => console.error('[sync]', e.message));
  }, delay);
  t.unref?.();
  timers.set(projectId, t);
}

export async function syncAllProjects() {
  const ids = db.prepare('SELECT id FROM projects').all().map((r) => r.id);
  const results = [];
  for (const id of ids) results.push({ id, ...(await syncProject(id)) });
  return results;
}

export function listProjectSync() {
  const settings = getSyncSettings();
  return db.prepare('SELECT id, name FROM projects ORDER BY updated_at DESC').all().map((p) => {
    const s = loadState(p.id);
    return {
      id: p.id,
      name: p.name,
      enabled: s.enabled && !hasCustomLocation(p.id),
      folder: s.folder,
      lastSyncedAt: s.lastSyncedAt,
      error: s.lastError,
      syncing: running.has(p.id),
      configured: Boolean(settings.root),
      ownFolder: hasCustomLocation(p.id),
      location: hasCustomLocation(p.id) ? projectPath(p.id) : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Resolving changes made in the folder

/**
 * Bring folder changes into the project ("import") or overwrite them with
 * the TexOwl version ("keep"). Imports are saved as a history checkpoint.
 */
export function resolveChanges(projectId, paths, action) {
  return enqueue(projectId, async () => {
    const settings = getSyncSettings();
    const state = loadState(projectId);
    if (!settings.root || !state.folder) throw Object.assign(new Error('This project is not synced yet.'), { status: 400 });
    const current = await syncInternal(projectId, { dryRun: true });
    const wanted = new Set(paths);
    const chosen = current.pending.filter((p) => wanted.has(p.path));
    const skipped = [];
    const root = projectPath(projectId);

    for (const item of chosen) {
      const rel = item.path;
      const inFolder = path.join(state.folder, ...rel.split('/'));
      const inProject = path.join(root, ...rel.split('/'));
      const valid = validateRelativePath(rel);
      if (!valid.ok) { skipped.push({ path: rel, reason: valid.error }); continue; }

      if (action === 'import') {
        if (item.change === 'deleted') {
          fs.rmSync(inProject, { force: true });
          db.prepare('DELETE FROM files WHERE project_id = ? AND path = ?').run(projectId, rel);
          continue;
        }
        // Checked and copied on disk: a large figure is not read into memory.
        const problem = validateFileOnDisk(inFolder, valid.extension);
        if (problem) { skipped.push({ path: rel, reason: problem }); continue; }
        const incomingBytes = fs.statSync(inFolder).size;
        const exists = fs.existsSync(inProject);
        const capacity = checkProjectCapacity(projectId, {
          additionalFiles: exists ? 0 : 1,
          additionalBytes: incomingBytes,
          replacedBytes: exists ? fs.statSync(inProject).size : 0,
        });
        if (capacity) { skipped.push({ path: rel, reason: capacity }); continue; }
        fs.mkdirSync(path.dirname(inProject), { recursive: true });
        atomicCopy(inFolder, inProject);
        if (!exists) {
          db.prepare('INSERT INTO files (id, project_id, path, type, size_bytes) VALUES (?, ?, ?, ?, ?)')
            .run(crypto.randomUUID(), projectId, rel, 'file', incomingBytes);
        }
      } else if (action === 'keep') {
        // The folder's version is moved to .texowl/replaced/, never deleted
        stashFolderFile(state.folder, rel);
        if (fs.existsSync(inProject)) atomicCopy(inProject, inFolder);
        // Forget the folder version so the next sync treats the files as equal
      }
      const s = loadState(projectId);
      delete s.manifest[rel];
      saveState(projectId, s);
    }

    // An imported delete or rename can take the main document away.
    if (action === 'import') {
      const mainFile = db.prepare('SELECT main_file FROM projects WHERE id = ?').get(projectId)?.main_file;
      const mainPath = mainFile && resolveInProject(projectId, mainFile);
      if (mainFile && !(mainPath && fs.existsSync(mainPath))) {
        db.prepare('UPDATE projects SET main_file = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(chooseMainFile(projectPath(projectId)), projectId);
      }
    }

    if (action === 'import' && chosen.length > skipped.length) {
      await checkpointProject(projectId, {
        trigger: 'sync-import',
        message: `Import ${chosen.length - skipped.length} change${chosen.length - skipped.length === 1 ? '' : 's'} from the sync folder`,
      });
    }
    const after = await syncInternal(projectId);
    return { ...after, skipped };
  });
}

/** Show the project's folder in Explorer / Finder / the file manager. */
export function openProjectFolder(projectId) {
  const settings = getSyncSettings();
  const state = loadState(projectId);
  const folder = hasCustomLocation(projectId) ? projectPath(projectId)
    : state.folder && fs.existsSync(state.folder) ? state.folder : settings.root;
  if (!folder || !fs.existsSync(folder)) throw Object.assign(new Error('There is no sync folder yet.'), { status: 400 });
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [folder]]
    : process.platform === 'darwin' ? ['open', [folder]] : ['xdg-open', [folder]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return folder;
}

// ---------------------------------------------------------------------------
// Triggers

let started = false;
export function startSyncService() {
  if (started) return;
  started = true;
  historyEvents.on('changed', (id) => scheduleProjectSync(id));
  historyEvents.on('checkpoint', (id) => scheduleProjectSync(id));
  // Catch up after a restart
  if (getSetting('sync.root')) {
    setTimeout(() => syncAllProjects().catch((e) => console.error('[sync]', e.message)), 3000).unref?.();
  }
}
