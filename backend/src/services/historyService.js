import fs from 'fs';
import { EventEmitter } from 'events';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  historyTempDir,
  projectPath,
  publishRepositoryPath,
  repositoryPath,
} from '../config/paths.js';
import { IGNORED_BUILD_SUFFIXES, isIgnoredBuildArtifact, validateExistingPath } from '../security/filePolicy.js';
import { unreadableText } from './fileVersions.js';
import { getObjectStore, getObjectStoreStatus } from './objectStore.js';

const execFileAsync = promisify(execFile);

/**
 * 'changed' (projectId): a project file was written; a checkpoint is scheduled.
 * 'checkpoint' (projectId, revision): a new history revision was committed.
 * Listeners (cloud folder sync) must never throw.
 */
export const historyEvents = new EventEmitter();
historyEvents.setMaxListeners(20);
const GIT = process.env.GIT_EXECUTABLE || 'git';
const HISTORY_AUTHOR_NAME = process.env.TEXOWL_HISTORY_AUTHOR_NAME || 'TexOwl History';
const HISTORY_AUTHOR_EMAIL = process.env.TEXOWL_HISTORY_AUTHOR_EMAIL || 'history@texowl.local';
const AUTOSAVE_IDLE_MS = Math.max(5_000, Number(process.env.TEXOWL_HISTORY_IDLE_MS) || 45_000);
const AUTOSAVE_MAX_MS = Math.max(AUTOSAVE_IDLE_MS, Number(process.env.TEXOWL_HISTORY_MAX_MS) || 300_000);
const BACKUP_DELAY_MS = Math.max(5_000, Number(process.env.TEXOWL_BACKUP_DELAY_MS) || 300_000);
const MAX_GIT_OUTPUT = 16 * 1024 * 1024;

const queues = new Map();
const checkpointTimers = new Map();
const backupTimers = new Map();
const generations = new Map();
// Projects whose repository was checked in this run. The check costs three
// Git calls, and it ran before every checkpoint and every history request.
const prepared = new Set();

// History is kept with Git. TexOwl works without it (no history then), so a
// computer without Git can still create and edit projects.
let gitCheck = null;
export function historyAvailable() {
  gitCheck ||= execFileAsync(GIT, ['--version'], { windowsHide: true }).then(() => true, () => false);
  return gitCheck;
}

function historyUnavailable() {
  return Object.assign(new Error(
    'Project history needs Git, which was not found on this computer. '
    + 'Install Git from https://git-scm.com and restart TexOwl. Your projects work normally without it.',
  ), { status: 503, code: 'HISTORY_UNAVAILABLE' });
}

function enqueue(projectId, operation) {
  const previous = queues.get(projectId) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  queues.set(projectId, current);
  current.finally(() => {
    if (queues.get(projectId) === current) queues.delete(projectId);
  }).catch(() => {});
  return current;
}

function gitArgs(projectId, args, { workTree = true } = {}) {
  // core.longpaths: deep thesis folders pass Windows' 260-character limit.
  // core.quotePath: file names with accents or non-Latin letters are printed
  // as they are, not as "\303\234bersicht.tex".
  const base = ['-c', 'core.longpaths=true', '-c', 'core.quotePath=false', `--git-dir=${repositoryPath(projectId)}`];
  if (workTree) base.push(`--work-tree=${projectPath(projectId)}`);
  return [...base, ...args];
}

async function runGit(projectId, args, options = {}) {
  const result = await execFileAsync(GIT, gitArgs(projectId, args, options), {
    windowsHide: true,
    encoding: options.encoding || 'utf8',
    maxBuffer: options.maxBuffer || MAX_GIT_OUTPUT,
    ...(options.timeout ? { timeout: options.timeout } : {}),
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: HISTORY_AUTHOR_NAME,
      GIT_AUTHOR_EMAIL: HISTORY_AUTHOR_EMAIL,
      GIT_COMMITTER_NAME: HISTORY_AUTHOR_NAME,
      GIT_COMMITTER_EMAIL: HISTORY_AUTHOR_EMAIL,
      ...options.env,
    },
  });
  return result.stdout;
}

// A file of a version is named as that version has it, whatever characters
// the name holds: never read as a pattern.
const literal = (relativePath) => `:(literal)${relativePath}`;

/** The path of a file in the history, or an error for the reply. */
function historyPath(relativePath) {
  const validation = validateExistingPath(relativePath);
  if (validation.ok) return validation.path;
  throw Object.assign(new Error(validation.error || 'Invalid file path'), { status: 400 });
}

/** runGit with text for the command's standard input (lists of paths). */
async function runGitWithInput(projectId, args, input) {
  const running = execFileAsync(GIT, gitArgs(projectId, args), {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: MAX_GIT_OUTPUT,
  });
  running.child.stdin.on('error', () => {}); // git ended first: its exit code tells
  running.child.stdin.end(input);
  return (await running).stdout;
}

async function hasHead(projectId) {
  try {
    await runGit(projectId, ['rev-parse', '--verify', 'HEAD'], { workTree: false });
    return true;
  } catch {
    return false;
  }
}

async function stagedChangesExist(projectId) {
  try {
    await runGit(projectId, ['diff', '--cached', '--quiet', '--exit-code']);
    return false;
  } catch (error) {
    if (error.code === 1) return true;
    throw error;
  }
}

function cleanText(value, fallback, maxLength = 120) {
  const result = String(value || '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  return (result || fallback).slice(0, maxLength);
}

const HISTORY_EXCLUDES = [
  '# Written by TexOwl: build files are not part of the history',
  ...IGNORED_BUILD_SUFFIXES.map((suffix) => `*${suffix}`),
  '',
].join('\n');

function writeHistoryExcludes(repoDir) {
  const file = path.join(repoDir, 'info', 'exclude');
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === HISTORY_EXCLUDES) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, HISTORY_EXCLUDES);
  } catch { /* history still works, just less tidy */ }
}

async function ensureRepositoryInternal(projectId) {
  if (!(await historyAvailable())) throw historyUnavailable();
  const sourceDir = projectPath(projectId);
  if (!fs.existsSync(sourceDir)) {
    const error = new Error('Project source directory is missing');
    error.status = 404;
    throw error;
  }

  const repoDir = repositoryPath(projectId);
  if (prepared.has(projectId) && fs.existsSync(path.join(repoDir, 'HEAD'))) return repoDir;
  prepared.delete(projectId);
  if (!fs.existsSync(path.join(repoDir, 'HEAD'))) {
    fs.mkdirSync(path.dirname(repoDir), { recursive: true });
    await execFileAsync(GIT, ['init', '--bare', repoDir], {
      windowsHide: true,
      encoding: 'utf8',
      maxBuffer: MAX_GIT_OUTPUT,
    });
    await runGit(projectId, ['symbolic-ref', 'HEAD', 'refs/heads/main'], { workTree: false });
    await runGit(projectId, ['config', 'user.name', HISTORY_AUTHOR_NAME], { workTree: false });
    await runGit(projectId, ['config', 'user.email', HISTORY_AUTHOR_EMAIL], { workTree: false });
    await runGit(projectId, ['config', 'receive.denyCurrentBranch', 'ignore'], { workTree: false });
  }

  // TexOwl restores the exact repository bytes on every platform. Inherit no
  // machine-global line-ending conversion (especially core.autocrlf on Windows).
  await runGit(projectId, ['config', 'core.autocrlf', 'false'], { workTree: false });
  await runGit(projectId, ['config', 'core.eol', 'lf'], { workTree: false });

  // Projects opened from an existing folder often hold LaTeX build files
  // (.aux, .log, ...): keep them out of the history.
  writeHistoryExcludes(repoDir);

  if (!(await hasHead(projectId))) {
    await checkpointInternal(projectId, {
      trigger: 'project-created',
      message: 'Project created',
      allowEmpty: true,
      skipEnsure: true,
    });
  }
  prepared.add(projectId);
  return repoDir;
}

// Git operations for one project run one at a time (enqueue), so an
// index.lock seen here was left by a git process that was killed (quit,
// update, crash). Left in place it fails every later checkpoint.
const STALE_LOCK_MS = 30_000;
function clearStaleIndexLock(projectId) {
  const lock = path.join(repositoryPath(projectId), 'index.lock');
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs > STALE_LOCK_MS) fs.rmSync(lock, { force: true });
  } catch { /* no lock */ }
}

// Links (symlinks, Windows junctions) inside a project can point anywhere on
// the computer. Git follows junctions, so without this a checkpoint would copy
// the outside files into history and a restore would overwrite them.
//
// A folder inside the project that is a Git repository of its own (a cloned
// figures or template folder) is recorded by "git add" as one placeholder
// entry, without its files; with no commit in it, "git add" fails outright.
// Those folders are found here too, and their files are recorded one by one
// (recordNestedFiles).
const MAX_LINK_SCAN_ENTRIES = 50_000;
export function scanProjectFolder(root) {
  const links = [];
  const nested = [];
  let seen = 0;
  const walk = (relative, depth) => {
    if (depth > 16 || seen > MAX_LINK_SCAN_ENTRIES) return;
    let entries;
    try { entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true }); } catch { return; }
    if (relative && entries.some((entry) => entry.name === '.git')) {
      nested.push(relative);
      return;
    }
    for (const entry of entries) {
      seen += 1;
      if (entry.name === '.git') continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) links.push(child);
      else if (entry.isDirectory()) walk(child, depth + 1);
    }
  };
  walk('', 0);
  return { links, nested };
}

export function findLinkedPaths(root) {
  return scanProjectFolder(root).links;
}

// The files of a folder that is a Git repository of its own: everything but
// its Git data, links and build files.
const MAX_NESTED_FILES = 100_000;
function filesInside(root, folder) {
  const files = [];
  const walk = (relative, depth) => {
    if (depth > 32 || files.length > MAX_NESTED_FILES) return;
    let entries;
    try { entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.isSymbolicLink()) continue;
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child, depth + 1);
      else if (entry.isFile() && !isIgnoredBuildArtifact(child)) files.push(child);
    }
  };
  walk(folder, 0);
  return files;
}

/**
 * Record the files of folders that are Git repositories of their own, as
 * ordinary files: new and changed ones are added, ones no longer on disk are
 * removed. A placeholder an older TexOwl recorded for such a folder goes.
 */
async function recordNestedFiles(projectId, folders) {
  if (!folders.length) return;
  const literal = folders.map((folder) => `:(literal)${folder}`);
  const recorded = (await runGit(projectId, ['ls-files', '-s', '-z', '--', ...literal])).split('\0').filter(Boolean);
  const paths = new Set();
  const placeholders = [];
  for (const line of recorded) {
    const tab = line.indexOf('\t');
    const file = line.slice(tab + 1);
    if (line.startsWith('160000 ')) placeholders.push(file);
    else paths.add(file);
  }
  if (placeholders.length) {
    await runGitWithInput(projectId, ['update-index', '--force-remove', '-z', '--stdin'], `${placeholders.join('\0')}\0`);
  }
  for (const folder of folders) {
    for (const file of filesInside(projectPath(projectId), folder)) paths.add(file);
  }
  if (paths.size) {
    await runGitWithInput(projectId, ['update-index', '--add', '--remove', '-z', '--stdin'], `${[...paths].join('\0')}\0`);
  }
}

// One file Git cannot read or add (a name Windows reserves, a file another
// program holds) must not stop the history of all the others.
async function addAllFiles(projectId, excluded) {
  const pathspec = ['--', '.', ...excluded.map((item) => `:(exclude,literal)${item}`)];
  try {
    await runGit(projectId, ['add', '--all', ...pathspec]);
  } catch (error) {
    try {
      await runGit(projectId, ['add', '--all', '--ignore-errors', ...pathspec]);
    } catch (again) {
      const detail = String(again.stderr || again.message || '');
      if (!/unable to index file|adding files failed|does not have a commit checked out|open\(/i.test(detail)) throw again;
    }
    console.error('[history] some files could not be recorded:', String(error.stderr || error.message).split('\n')[0]);
  }
}

/**
 * A checker for single paths, with no size limit: returns the first link on
 * the way to `relativePath` (a folder on the way, or the file itself), or
 * null. findLinkedPaths stops early in very large projects, so every path
 * Git is about to record or write is checked with this as well.
 */
function linkChecker(root) {
  const cache = new Map(); // relative path -> the link it is or passes, or null
  return (relativePath) => {
    let prefix = '';
    for (const part of relativePath.split('/')) {
      prefix = prefix ? `${prefix}/${part}` : part;
      if (!cache.has(prefix)) {
        let linked = null;
        try { if (fs.lstatSync(path.join(root, prefix)).isSymbolicLink()) linked = prefix; } catch { /* not there */ }
        cache.set(prefix, linked);
      }
      if (cache.get(prefix)) return cache.get(prefix);
    }
    return null;
  };
}

function linkedPathError(link) {
  return Object.assign(new Error(
    `This version has files inside "${link}", which is a link to a folder outside the project. `
    + 'TexOwl will not write through it. Remove the link from the project folder, then restore again.',
  ), { status: 400 });
}

async function checkpointInternal(projectId, options = {}) {
  if (!options.skipEnsure) await ensureRepositoryInternal(projectId);
  clearStaleIndexLock(projectId);
  const { links, nested } = scanProjectFolder(projectPath(projectId));
  if (links.length) {
    // Drop anything an older TexOwl already recorded through a link.
    await runGit(projectId, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...links.map((link) => `:(literal)${link}`)]);
  }
  if (options.forget?.length) {
    // A rename that only changes capitals ("Chapter.tex" to "chapter.tex"):
    // on Windows and macOS Git takes both for one file and would keep the old
    // name for ever. Dropped here, it is recorded again under the new one.
    await runGit(projectId, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...options.forget.map(literal)]);
  }
  await addAllFiles(projectId, [...links, ...nested]);
  await recordNestedFiles(projectId, nested);
  // A link or a repository folder the scan above did not reach (very large
  // project): take back whatever Git just recorded through or for it.
  const isLinked = linkChecker(projectPath(projectId));
  const staged = (await runGit(projectId, ['diff', '--cached', '--raw', '--no-renames', '-z', '--diff-filter=ACMRT'])).split('\0');
  const missed = new Set();
  const missedNested = [];
  for (let i = 0; i + 1 < staged.length; i += 2) {
    const file = staged[i + 1];
    const link = isLinked(file);
    if (link) missed.add(link);
    else if (staged[i].split(' ')[1] === '160000') missedNested.push(file);
  }
  if (missed.size) {
    await runGit(projectId, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...[...missed].map((link) => `:(literal)${link}`)]);
  }
  await recordNestedFiles(projectId, missedNested);
  const changed = await stagedChangesExist(projectId);
  if (!changed && !options.allowEmpty) {
    return (await runGit(projectId, ['rev-parse', 'HEAD'], { workTree: false })).trim();
  }

  const trigger = cleanText(options.trigger, 'manual', 40).toLowerCase();
  const label = options.label ? cleanText(options.label, '', 100) : '';
  const subject = cleanText(options.message, label ? `Version: ${label}` : 'TexOwl checkpoint');
  const metadata = [`TexOwl-Trigger: ${trigger}`];
  if (label) metadata.push(`TexOwl-Label: ${label}`);
  // --no-verify: a global hook of the user's (core.hooksPath) must not block
  // TexOwl's private history.
  const args = ['commit', '--no-gpg-sign', '--no-verify', '-m', subject, '-m', metadata.join('\n')];
  if (!changed) args.push('--allow-empty');
  await runGit(projectId, args);
  const revision = (await runGit(projectId, ['rev-parse', 'HEAD'], { workTree: false })).trim();
  scheduleRepositoryBackup(projectId);
  historyEvents.emit('checkpoint', projectId, revision);
  return revision;
}

/** Set up the project's history; does nothing when Git is missing. */
export async function ensureProjectHistory(projectId) {
  if (!(await historyAvailable())) return null;
  return enqueue(projectId, () => ensureRepositoryInternal(projectId));
}

/** Save a checkpoint; returns null (no history) when Git is missing. */
export async function checkpointProject(projectId, options = {}) {
  if (!(await historyAvailable())) return null;
  return enqueue(projectId, () => checkpointInternal(projectId, options));
}

/**
 * Work that reads the project's history repository and must not run while a
 * checkpoint or a restore does (pushing to GitHub). `work` receives
 * `git(args, options)` for commands in the repository and
 * `checkpoint(options)`, which records the project as it is now and returns
 * the revision.
 */
export async function useProjectRepository(projectId, work) {
  if (!(await historyAvailable())) throw historyUnavailable();
  return enqueue(projectId, () => work({
    git: (args, options) => runGit(projectId, args, options),
    checkpoint: (options = {}) => {
      clearCheckpointTimers(projectId);
      return checkpointInternal(projectId, options);
    },
  }));
}

function clearCheckpointTimers(projectId) {
  const timers = checkpointTimers.get(projectId);
  if (!timers) return;
  clearTimeout(timers.idle);
  clearTimeout(timers.maximum);
  checkpointTimers.delete(projectId);
}

export function scheduleProjectCheckpoint(projectId, options = {}) {
  historyEvents.emit('changed', projectId);
  const existing = checkpointTimers.get(projectId);
  if (existing) clearTimeout(existing.idle);

  const run = () => {
    clearCheckpointTimers(projectId);
    checkpointProject(projectId, {
      trigger: options.trigger || 'autosave',
      message: options.message || 'Automatic checkpoint',
    }).catch((error) => console.error('[history checkpoint]', error.message));
  };
  const idle = setTimeout(run, AUTOSAVE_IDLE_MS);
  idle.unref?.();
  const maximum = existing?.maximum || setTimeout(run, AUTOSAVE_MAX_MS);
  maximum.unref?.();
  checkpointTimers.set(projectId, { idle, maximum });
}

export async function flushProjectCheckpoint(projectId, options = {}) {
  clearCheckpointTimers(projectId);
  return checkpointProject(projectId, options);
}

/**
 * A checkpoint that never blocks the action it accompanies (compiling,
 * creating or renaming files): a history problem is logged, not thrown.
 */
export async function tryProjectCheckpoint(projectId, options = {}) {
  try {
    return await flushProjectCheckpoint(projectId, options);
  } catch (error) {
    console.error(`[history ${options.trigger || 'checkpoint'}]`, error.message);
    return null;
  }
}

function parseMetadata(body) {
  return {
    trigger: body.match(/^TexOwl-Trigger:\s*(.+)$/mi)?.[1]?.trim() || 'external',
    label: body.match(/^TexOwl-Label:\s*(.+)$/mi)?.[1]?.trim() || null,
  };
}

function parseChangedFiles(output) {
  return output.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const fields = line.split('\t');
    const status = fields[0];
    if (status.startsWith('R') || status.startsWith('C')) {
      return { status: status[0], previousPath: fields[1], path: fields[2] };
    }
    return { status: status[0], path: fields[1] };
  });
}

async function resolveRevision(projectId, revision) {
  if (!/^[a-f0-9]{7,64}$/i.test(String(revision || ''))) {
    const error = new Error('Invalid history revision');
    error.status = 400;
    throw error;
  }
  try {
    return (await runGit(projectId, ['rev-parse', '--verify', `${revision}^{commit}`], { workTree: false })).trim();
  } catch {
    const error = new Error('History revision not found');
    error.status = 404;
    throw error;
  }
}

async function revisionDetailsInternal(projectId, revision) {
  const hash = await resolveRevision(projectId, revision);
  const raw = await runGit(projectId, ['show', '-s', '--format=%H%x00%P%x00%aI%x00%s%x00%b', hash], { workTree: false });
  const [id, parents, createdAt, message, body = ''] = raw.replace(/\r?\n$/, '').split('\0');
  const changed = parseChangedFiles(await runGit(
    projectId,
    ['diff-tree', '--root', '--no-commit-id', '--name-status', '-r', '-M', hash],
    { workTree: false },
  ));
  return {
    id,
    shortId: id.slice(0, 8),
    parentId: parents.split(' ')[0] || null,
    createdAt,
    message,
    ...parseMetadata(body),
    changedFiles: changed,
  };
}

export function listProjectHistory(projectId, { limit = 50 } = {}) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const count = Math.min(100, Math.max(1, Number(limit) || 50));
    const hashes = (await runGit(projectId, ['rev-list', `--max-count=${count}`, 'HEAD'], { workTree: false }))
      .trim().split(/\r?\n/).filter(Boolean);
    const revisions = [];
    for (const hash of hashes) revisions.push(await revisionDetailsInternal(projectId, hash));
    return revisions;
  });
}

export function getProjectRevision(projectId, revision) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    return revisionDetailsInternal(projectId, revision);
  });
}

export function getProjectHistoryState(projectId) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const head = (await runGit(projectId, ['rev-parse', 'HEAD'], { workTree: false })).trim();
    return {
      head,
      generation: generations.get(projectId) || 0,
      objectStore: getObjectStoreStatus(),
    };
  });
}

export function getRevisionFile(projectId, revision, relativePath) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const file = historyPath(relativePath);
    const hash = await resolveRevision(projectId, revision);
    let bytes;
    try {
      bytes = await runGit(projectId, ['show', `${hash}:${file}`], { maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' });
    } catch {
      const error = new Error('File does not exist in this version');
      error.status = 404;
      throw error;
    }
    // As for the file on disk: shown as text only when it is text.
    const unreadable = unreadableText(bytes);
    if (unreadable) throw Object.assign(new Error(unreadable.message), { status: 415, code: unreadable.code });
    return bytes.toString('utf8');
  });
}

export function getRevisionDiff(projectId, revision, relativePath = null) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const hash = await resolveRevision(projectId, revision);
    const args = ['diff', '--no-ext-diff', '--unified=3', hash, 'HEAD'];
    if (relativePath) args.push('--', literal(historyPath(relativePath)));
    const patch = await runGit(projectId, args, { maxBuffer: 2 * 1024 * 1024 });
    return { patch: patch.slice(0, 512 * 1024), truncated: patch.length > 512 * 1024 };
  });
}

export function createRevisionArchive(projectId, revision) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const hash = await resolveRevision(projectId, revision);
    const target = path.join(historyTempDir, `${projectId}-${hash.slice(0, 12)}-${Date.now()}.zip`);
    await runGit(projectId, ['archive', '--format=zip', `--output=${target}`, hash], { workTree: false });
    return target;
  });
}

/**
 * The tree a whole-project restore writes. Older TexOwl recorded a folder
 * that is a Git repository of its own as one link to a commit of that
 * repository, not as files. Such a version says nothing about the folder's
 * files, so restoring it leaves them as they are now; taken literally, it
 * would delete them all. Returns `hash` itself when it has no such link.
 */
async function treeKeepingRepositoryFolders(projectId, hash) {
  const entries = (await runGit(projectId, ['ls-tree', '-r', '-z', hash], { workTree: false })).split('\0');
  const linked = entries
    .filter((entry) => entry.startsWith('160000 '))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1));
  if (!linked.length) return hash;

  const index = path.join(repositoryPath(projectId), `restore-index-${process.pid}`);
  // An index of its own: nothing in the project folder or the real index is
  // touched here (Git still wants to know the work tree for these commands).
  const scratch = { env: { GIT_INDEX_FILE: index } };
  try {
    await runGit(projectId, ['read-tree', hash], scratch);
    for (const folder of linked) {
      await runGit(projectId, ['update-index', '--force-remove', '--', folder], scratch);
      let now = null; // the folder's files as the safety checkpoint just recorded them
      try {
        const object = (await runGit(projectId, ['rev-parse', '--verify', '-q', `HEAD:${folder}`], { workTree: false })).trim();
        const kind = (await runGit(projectId, ['cat-file', '-t', object], { workTree: false })).trim();
        if (kind === 'tree') now = object;
      } catch { /* no such folder now: nothing to keep */ }
      if (now) await runGit(projectId, ['read-tree', `--prefix=${folder}/`, now], scratch);
    }
    return (await runGit(projectId, ['write-tree'], scratch)).trim();
  } finally {
    fs.rmSync(index, { force: true });
    fs.rmSync(`${index}.lock`, { force: true });
  }
}

export function restoreProjectRevision(projectId, revision, relativePath = null) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const hash = await resolveRevision(projectId, revision);
    const safetyRevision = await checkpointInternal(projectId, {
      trigger: 'pre-restore',
      message: `Safety checkpoint before restoring ${hash.slice(0, 8)}`,
      allowEmpty: true,
      skipEnsure: true,
    });

    if (relativePath) {
      const file = historyPath(relativePath);
      const link = linkChecker(projectPath(projectId))(file);
      if (link) throw linkedPathError(link);
      try {
        await runGit(projectId, ['checkout', hash, '--', literal(file)]);
      } catch {
        const error = new Error('That file does not exist in the selected version');
        error.status = 404;
        throw error;
      }
    } else {
      // Every file the restore would write, checked on disk (no size limit).
      const isLinked = linkChecker(projectPath(projectId));
      const tracked = (await runGit(projectId, ['ls-tree', '-r', '--name-only', '-z', hash], { workTree: false })).split('\0');
      for (const file of tracked) {
        const link = file && isLinked(file);
        if (link) throw linkedPathError(link);
      }
      await runGit(projectId, ['read-tree', '--reset', '-u', await treeKeepingRepositoryFolders(projectId, hash)]);
    }

    const restoredRevision = await checkpointInternal(projectId, {
      trigger: relativePath ? 'file-restored' : 'project-restored',
      message: relativePath
        ? `Restore ${relativePath} from ${hash.slice(0, 8)}`
        : `Restore project from ${hash.slice(0, 8)}`,
      skipEnsure: true,
    });
    const generation = (generations.get(projectId) || 0) + 1;
    generations.set(projectId, generation);
    return { restoredRevision, safetyRevision, generation };
  });
}

export function getProjectGeneration(projectId) {
  return generations.get(projectId) || 0;
}

export function scheduleRepositoryBackup(projectId) {
  if (backupTimers.has(projectId)) clearTimeout(backupTimers.get(projectId));
  const timer = setTimeout(() => {
    backupTimers.delete(projectId);
    backupProjectRepository(projectId).catch((error) => console.error('[history backup]', error.message));
  }, BACKUP_DELAY_MS);
  timer.unref?.();
  backupTimers.set(projectId, timer);
}

export async function backupProjectRepository(projectId) {
  if (!(await historyAvailable())) return null;
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const head = (await runGit(projectId, ['rev-parse', 'HEAD'], { workTree: false })).trim();
    const temporary = path.join(historyTempDir, `${projectId}-${process.pid}-${Date.now()}.bundle`);
    try {
      await runGit(projectId, ['bundle', 'create', temporary, '--all'], { workTree: false });
      const store = getObjectStore();
      const key = `repositories/${projectId}/latest.bundle`;
      const result = await store.putFile(key, temporary);
      await store.putJson(`repositories/${projectId}/latest.json`, {
        format: 'texowl-git-bundle-v1',
        projectId,
        head,
        createdAt: new Date().toISOString(),
        size: result.size,
      });
      return { ...result, head };
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  });
}

/**
 * Write the project's full history as one Git bundle file (restore with
 * `git clone history.bundle`). Written to a temporary name first, then
 * renamed, so a cloud sync client never uploads a half-written bundle.
 * @returns {Promise<string>} the HEAD revision in the bundle
 */
export function writeHistoryBundle(projectId, destination) {
  return enqueue(projectId, async () => {
    await ensureRepositoryInternal(projectId);
    const head = (await runGit(projectId, ['rev-parse', 'HEAD'], { workTree: false })).trim();
    const temporary = path.join(historyTempDir, `${projectId}-${process.pid}-${Date.now()}-sync.bundle`);
    fs.mkdirSync(historyTempDir, { recursive: true });
    try {
      await runGit(projectId, ['bundle', 'create', temporary, '--all'], { workTree: false });
      const partial = `${destination}.partial`;
      fs.copyFileSync(temporary, partial);
      fs.renameSync(partial, destination);
      return head;
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  });
}

export async function removeProjectHistory(projectId) {
  clearCheckpointTimers(projectId);
  if (backupTimers.has(projectId)) clearTimeout(backupTimers.get(projectId));
  backupTimers.delete(projectId);
  generations.delete(projectId);
  await enqueue(projectId, async () => {
    prepared.delete(projectId);
    fs.rmSync(repositoryPath(projectId), { recursive: true, force: true });
    fs.rmSync(publishRepositoryPath(projectId), { recursive: true, force: true });
    const store = getObjectStore();
    await Promise.all([
      store.deleteObject(`repositories/${projectId}/latest.bundle`),
      store.deleteObject(`repositories/${projectId}/latest.json`),
    ]);
  });
}
