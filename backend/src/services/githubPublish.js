/**
 * Push a project to a GitHub repository.
 *
 * Every change is already a version in the project's local History. Pushing
 * is a separate step that happens only when the user asks for it: the
 * project as it is now becomes one commit on the linked repository's branch.
 *
 * Rules:
 * - Nothing on GitHub is ever overwritten. The new commit goes on top of
 *   what the branch holds; when that is not what TexOwl pushed last, the
 *   push stops and the user is asked first.
 * - GitHub refuses files over 100 MB. Such files are left out of the push
 *   and named to the user; they stay in the project and its local History.
 * - A project whose folder is a Git repository of the user's own is theirs
 *   to push with their own tools.
 * - The local History is never changed by anything here. The commit is made
 *   in a small repository of its own (DATA_DIR/github/<project>.git) that
 *   borrows the file contents from the History repository. It keeps one
 *   reference, to the commit the branch held when TexOwl last looked, so
 *   that the next push sends only what changed.
 */
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import db from '../db/database.js';
import { projectPath, publishRepositoryPath, repositoryPath } from '../config/paths.js';
import {
  getToken, githubRequest, githubWeb, isConfigured, signedInUser,
} from './githubAccount.js';
import { useProjectRepository } from './historyService.js';
import { ownGitOptions } from './gitNetwork.js';

const execFileAsync = promisify(execFile);
const GIT = process.env.GIT_EXECUTABLE || 'git';
const MB = 1024 * 1024;

// Tests run against a fake GitHub on 127.0.0.1 (see githubAccount.js) and
// push to bare repositories in a folder next to it. Outside tests the only
// place a push can go is https://github.com.
const TESTING = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEXOWL_TEST_GITHUB || '');
const TEST_REMOTES = TESTING && process.env.TEXOWL_TEST_GITHUB_REMOTES ? process.env.TEXOWL_TEST_GITHUB_REMOTES : null;
const testNumber = (name, fallback) => {
  const value = TESTING ? Number.parseInt(process.env[name] || '', 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
// GitHub's own limits: a file over 100 MB is refused, one over 50 MB is
// accepted with a warning.
const REFUSED_BYTES = testNumber('TEXOWL_TEST_GITHUB_REFUSED_BYTES', 100 * MB);
const WARNED_BYTES = testNumber('TEXOWL_TEST_GITHUB_WARNED_BYTES', 50 * MB);
const NETWORK_TIMEOUT_MS = 10 * 60 * 1000;

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
const signedOut = () => fail(401, 'Connect your GitHub account first.', 'GITHUB_SIGNED_OUT');

const OWN_REPOSITORY = 'This project\'s folder is a Git repository of your own. Push it with your own Git tools; '
  + 'TexOwl does not push it, so the two never disagree about what is on GitHub.';

/* ------------------------------------------------------------------ link -- */

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^(?!-)[A-Za-z0-9._/-]{1,200}$/;

function parseRepository(input) {
  const text = String(input || '').trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const [owner, name, ...rest] = text.split('/');
  if (rest.length || !OWNER.test(owner || '') || !NAME.test(name || '') || name === '.' || name === '..') {
    throw fail(400, 'Name the repository as owner/name, for example octocat/thesis.');
  }
  return { owner, name };
}

/** The branch pushes go to: the repository's default branch. */
function defaultBranch(data) {
  const branch = String(data?.default_branch || '');
  if (!branch) return 'main';
  if (!BRANCH.test(branch) || branch.includes('..') || branch.endsWith('/') || branch.endsWith('.lock')) {
    throw fail(400, 'The main branch of this repository has a name TexOwl cannot push to. '
      + 'Rename the branch on github.com (letters, digits, dots, hyphens, underscores and slashes), then choose the repository again.');
  }
  return branch;
}

/** "owner/name" as GitHub gave it, when it is a name TexOwl would accept; otherwise the fallback. */
function repositoryName(fullName, fallback) {
  try {
    const { owner, name } = parseRepository(fullName);
    return `${owner}/${name}`;
  } catch {
    return fallback;
  }
}

// Projects with a push under way: one at a time, and the connection stays as it is meanwhile.
const pushing = new Set();
/** Whether a push of this project is under way (the project is then not deleted). */
export const isPushing = (projectId) => pushing.has(projectId);
const assertNotPushing = (projectId) => {
  if (pushing.has(projectId)) throw fail(409, 'This project is being pushed to GitHub right now. Try again when the push has finished.');
};

const readLink = (projectId) => db.prepare('SELECT * FROM github_links WHERE project_id = ?').get(projectId) || null;

function saveLink(projectId, { repo, branch, isPrivate }) {
  assertNotPushing(projectId);
  db.prepare(`
    INSERT INTO github_links (project_id, repo, branch, private) VALUES (?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET
      repo = excluded.repo, branch = excluded.branch, private = excluded.private,
      pushed_commit = NULL, pushed_revision = NULL, pushed_at = NULL, linked_at = CURRENT_TIMESTAMP
  `).run(projectId, repo, branch, isPrivate ? 1 : 0);
  // What was fetched from another repository says nothing about this one.
  fs.rmSync(publishRepositoryPath(projectId), { recursive: true, force: true });
}

const publicLink = (link) => link && {
  repo: link.repo,
  branch: link.branch,
  private: Boolean(link.private),
  url: `${githubWeb()}/${link.repo}`,
  pushedAt: link.pushed_at || null,
  pushedCommit: link.pushed_commit || null,
};

const hasOwnRepository = (projectId) => fs.existsSync(path.join(projectPath(projectId), '.git'));

/** Connect the project to a repository that exists. */
export async function linkRepository(projectId, repository) {
  const { owner, name } = parseRepository(repository);
  const reply = await githubRequest(`/repos/${owner}/${name}`);
  if (reply.status === 404) {
    throw fail(404, `GitHub has no repository ${owner}/${name}, or your account cannot see it.`);
  }
  if (!reply.ok) throw fail(502, `GitHub answered ${reply.status}.`);
  if (reply.data?.archived) throw fail(409, 'This repository is archived on GitHub, so nothing can be pushed to it.');
  if (reply.data?.permissions && !reply.data.permissions.push) {
    throw fail(403, `Your GitHub account may read ${owner}/${name} but not push to it.`);
  }
  const branch = defaultBranch(reply.data);
  saveLink(projectId, { repo: repositoryName(reply.data?.full_name, `${owner}/${name}`), branch, isPrivate: reply.data?.private });
  return publicLink(readLink(projectId));
}

/** Make a new repository in the user's account and connect the project to it. */
export async function createRepository(projectId, { name, isPrivate = true, description = '' } = {}) {
  const repoName = String(name || '').trim();
  if (!NAME.test(repoName) || repoName === '.' || repoName === '..') {
    throw fail(400, 'A repository name may hold letters, digits, dots, hyphens and underscores (up to 100).');
  }
  const reply = await githubRequest('/user/repos', {
    method: 'POST',
    body: {
      name: repoName,
      private: Boolean(isPrivate),
      description: String(description || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300),
      auto_init: false,
    },
  });
  if (reply.status === 422) {
    const said = JSON.stringify(reply.data || '');
    throw /already exists/i.test(said)
      ? fail(409, `Your GitHub account already has a repository named ${repoName}. Choose another name, or use the existing repository.`)
      : fail(400, `GitHub did not accept the repository name ${repoName}.`);
  }
  if (reply.status === 403) {
    throw fail(403, 'GitHub did not allow this sign-in to create a repository. Create it on github.com, then choose it here.');
  }
  const created = reply.ok ? repositoryName(reply.data?.full_name, null) : null;
  if (!created) throw fail(502, `GitHub answered ${reply.status}.`);
  const branch = defaultBranch(reply.data);
  saveLink(projectId, { repo: created, branch, isPrivate: reply.data.private });
  return publicLink(readLink(projectId));
}

/** Forget the connection. The repository on GitHub is not touched. */
export function unlinkRepository(projectId) {
  assertNotPushing(projectId);
  db.prepare('DELETE FROM github_links WHERE project_id = ?').run(projectId);
  fs.rmSync(publishRepositoryPath(projectId), { recursive: true, force: true });
}

/* -------------------------------------------------------------- snapshot -- */

/**
 * What a push would send, made from the latest local version: all its files
 * except those GitHub would refuse. With `build`, also the Git tree of
 * that. Changes nothing in the History.
 */
async function publishTree(projectId, git, { build = true } = {}) {
  const listing = (await git(['ls-tree', '-r', '-l', '-z', 'HEAD'], { workTree: false, maxBuffer: 64 * MB }))
    .split('\0').filter(Boolean);
  const snapshot = { tree: null, files: 0, bytes: 0, skipped: [], large: [] };
  for (const line of listing) {
    const tab = line.indexOf('\t');
    const [, type, , size] = line.slice(0, tab).split(/\s+/);
    const file = line.slice(tab + 1);
    const bytes = Number(size) || 0;
    if (type !== 'blob') {
      // A link to a commit of another repository (recorded by older TexOwl).
      snapshot.skipped.push({ path: file, bytes: 0, reason: 'repository' });
    } else if (bytes > REFUSED_BYTES) {
      snapshot.skipped.push({ path: file, bytes, reason: 'too-large' });
    } else {
      snapshot.files += 1;
      snapshot.bytes += bytes;
      if (bytes > WARNED_BYTES) snapshot.large.push({ path: file, bytes });
    }
  }
  if (!build) return snapshot;
  if (!snapshot.skipped.length) {
    snapshot.tree = (await git(['rev-parse', 'HEAD^{tree}'], { workTree: false })).trim();
    return snapshot;
  }
  // An index of its own, so the project folder and the History's index stay
  // as they are; the few new tree objects are written to the publish
  // repository, where the pushed commit keeps them.
  await ensurePublishRepository(projectId);
  const index = path.join(publishRepositoryPath(projectId), `publish-index-${process.pid}`);
  const scratch = {
    env: {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: path.join(publishRepositoryPath(projectId), 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: borrowedObjects(projectId),
    },
  };
  try {
    await git(['read-tree', 'HEAD'], scratch);
    const paths = snapshot.skipped.map((item) => item.path);
    for (let start = 0; start < paths.length; start += 200) {
      await git(['update-index', '--force-remove', '--', ...paths.slice(start, start + 200)], scratch);
    }
    snapshot.tree = (await git(['write-tree'], scratch)).trim();
  } finally {
    fs.rmSync(index, { force: true });
    fs.rmSync(`${index}.lock`, { force: true });
  }
  return snapshot;
}

/* ------------------------------------------------------------------- git -- */

/**
 * The History repository's objects, as Git wants the folder named in
 * GIT_ALTERNATE_OBJECT_DIRECTORIES: a list, so a folder whose name holds the
 * list separator is written in quotes.
 */
function borrowedObjects(projectId) {
  const folder = path.join(repositoryPath(projectId), 'objects');
  return folder.includes(path.delimiter) || folder.startsWith('"')
    ? `"${folder.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    : folder;
}

const remoteUrl = (repo) => (TEST_REMOTES ? path.join(TEST_REMOTES, `${repo}.git`) : `https://github.com/${repo}.git`);

/** Environment for a Git command that talks to GitHub: the sign-in, and never a prompt. */
function networkEnv(token) {
  const env = {
    GIT_TERMINAL_PROMPT: '0', // never wait for a password prompt
    GCM_INTERACTIVE: 'never',
  };
  if (token) {
    // Passed in the environment (not argv), for this command only.
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    Object.assign(env, {
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
      GIT_CONFIG_KEY_1: 'credential.helper',
      GIT_CONFIG_VALUE_1: '',
    });
  }
  return env;
}

/**
 * A Git command in the project's publish repository. `url`: the address a
 * command that talks to GitHub uses. Only https to GitHub (and, in tests, a
 * folder of this computer), and none of the user's own hooks or address
 * rewrites: see gitNetwork.js.
 */
async function publishGit(projectId, args, { env = {}, timeout = 60000, url = null } = {}) {
  const own = ownGitOptions({ url, localFolders: Boolean(TEST_REMOTES) });
  const result = await execFileAsync(GIT, [`--git-dir=${publishRepositoryPath(projectId)}`, ...own, ...args], {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 16 * MB,
    timeout,
    // The file contents are in the History repository; this one borrows them.
    env: { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: borrowedObjects(projectId), ...env },
  });
  return result.stdout;
}

const remoteRef = (link) => `refs/remotes/github/${link.branch}`;

async function ensurePublishRepository(projectId) {
  const folder = publishRepositoryPath(projectId);
  if (fs.existsSync(path.join(folder, 'HEAD'))) return;
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  await execFileAsync(GIT, ['init', '--bare', folder], { windowsHide: true, encoding: 'utf8' });
}

/** What a failed Git command means for the user. Never carries the command line or the sign-in. */
function networkError(error, token, link) {
  let text = String(error?.stderr || error?.message || '');
  if (token) {
    text = text.split(token).join('***')
      .split(Buffer.from(`x-access-token:${token}`).toString('base64')).join('***');
  }
  if (error?.killed) return fail(504, 'GitHub did not answer in time. Check your internet connection and try again.');
  if (/Authentication failed|could not read Username|invalid credentials|HTTP 401|returned error: 401/i.test(text)) {
    return fail(401, 'GitHub did not accept the sign-in. Sign in to GitHub again, then push.', 'GITHUB_SIGNED_OUT');
  }
  if (/GH001|Large files detected|exceeds GitHub's file size limit/i.test(text)) {
    return fail(413, 'GitHub refused the push because a file is larger than it allows (100 MB).');
  }
  if (/protected branch|GH006/i.test(text)) {
    return fail(403, `The branch ${link.branch} is protected on GitHub, so TexOwl cannot push to it.`);
  }
  if (/GH013|rule violations|push declined/i.test(text)) {
    console.error('[github push]', text.slice(0, 2000));
    return fail(403, `GitHub's rules for ${link.repo} refused this push: a rule set on the repository, or something in a file that GitHub takes for a password or key.`);
  }
  // After GitHub's own refusals: those list file names, which may hold these words.
  if (/Repository not found|not found|HTTP 404|returned error: 404|does not appear to be a git repository/i.test(text)) {
    return fail(404, `GitHub has no repository ${link.repo} any more, or your account cannot reach it. Connect the project to a repository again.`);
  }
  if (/transport '[^']*' not allowed/i.test(text)) {
    return fail(502, 'Git on this computer is set up to reach GitHub another way than https, which TexOwl does not use. '
      + 'The log has the details.');
  }
  if (/\[rejected\]|non-fast-forward|fetch first|stale info/i.test(text)) {
    return fail(409, 'The repository on GitHub changed while TexOwl was pushing. Push again.', 'GITHUB_REMOTE_CHANGED');
  }
  if (/HTTP 403|returned error: 403|Permission to .* denied/i.test(text)) {
    return fail(403, `Your GitHub account may not push to ${link.repo}.`);
  }
  if (/Could not resolve host|unable to access|Failed to connect|timed out|Connection (was )?reset|SSL/i.test(text)) {
    return fail(503, 'TexOwl could not reach github.com. Check your internet connection.');
  }
  console.error('[github push]', text.slice(0, 2000));
  return fail(502, 'The push to GitHub did not go through. Try again; if it keeps failing, the log has the details.');
}

/**
 * The same, after asking GitHub whether the sign-in itself is still good:
 * Git reports "no sign-in" both for a sign-in GitHub no longer accepts and
 * for a repository this sign-in may not reach.
 */
async function networkFailure(error, token, link) {
  const failure = networkError(error, token, link);
  if (failure.code !== 'GITHUB_SIGNED_OUT') return failure;
  try {
    await githubRequest('/user'); // forgets the sign-in when GitHub refuses it
  } catch (checked) {
    return checked;
  }
  return fail(403, `GitHub did not let your account reach ${link.repo}. If the repository belongs to an organisation, `
    + 'the organisation may have to approve TexOwl first (github.com, Settings, Applications).');
}

/** The commit the branch holds on GitHub now (fetched), or null when the branch is not there yet. */
async function fetchRemoteTip(projectId, link, token) {
  const url = remoteUrl(link.repo);
  const env = networkEnv(token);
  try {
    const listed = await publishGit(projectId, ['ls-remote', url, `refs/heads/${link.branch}`], { env, url, timeout: NETWORK_TIMEOUT_MS });
    const tip = listed.split('\n').map((line) => line.trim().split(/\s+/))
      .find(([hash, ref]) => ref === `refs/heads/${link.branch}` && /^[0-9a-f]{40,64}$/.test(hash || ''))?.[0];
    if (!tip) return null;
    const kept = () => publishGit(projectId, ['rev-parse', '--verify', '--quiet', remoteRef(link)]).then((out) => out.trim(), () => '');
    if (await kept() === tip) return tip;
    // Only the newest commit is needed: the new one goes on top of it.
    await publishGit(projectId, [
      'fetch', '--no-tags', '--depth=1', url, `+refs/heads/${link.branch}:${remoteRef(link)}`,
    ], { env, url, timeout: NETWORK_TIMEOUT_MS });
    // What was fetched, which is newer than what was listed when the branch moved in between.
    return await kept() || tip;
  } catch (error) {
    throw await networkFailure(error, token, link);
  }
}

/**
 * The branch TexOwl pushed to is not on GitHub any more: it was renamed
 * (master to main, say) or deleted. Pushing to the old name would make a
 * second, unrelated branch, so the push follows the repository's default
 * branch. Returns the changed connection, or null when there is nothing to
 * follow.
 */
async function followDefaultBranch(projectId, link) {
  const reply = await githubRequest(`/repos/${link.repo}`);
  if (reply.status === 404) {
    throw fail(404, `GitHub has no repository ${link.repo} any more, or your account cannot reach it. Connect the project to a repository again.`);
  }
  if (!reply.ok) throw fail(502, `GitHub answered ${reply.status}.`);
  const branch = defaultBranch(reply.data);
  if (branch === link.branch) return null;
  db.prepare('UPDATE github_links SET branch = ? WHERE project_id = ?').run(branch, projectId);
  return readLink(projectId);
}

/* ------------------------------------------------------------------- API -- */

// Looking at the state records pending edits the way autosave does a moment later.
const AUTOMATIC = { trigger: 'autosave', message: 'Automatic checkpoint' };

/** The tree of a commit, read from the commit itself. */
async function treeOfCommit(projectId, commit) {
  const text = await publishGit(projectId, ['cat-file', 'commit', commit]);
  return text.match(/^tree ([0-9a-f]{40,64})$/m)?.[1] || null;
}

/** What the page shows: the account, the connection, and whether there is something to push. */
export async function getPublishState(projectId) {
  const link = readLink(projectId);
  const user = signedInUser();
  const ownRepository = hasOwnRepository(projectId);
  let changed = null;
  let historyError = null;
  if (link && !ownRepository) {
    try {
      const revision = await useProjectRepository(projectId, ({ checkpoint }) => checkpoint(AUTOMATIC));
      changed = revision !== link.pushed_revision;
    } catch (error) {
      historyError = error.status ? error.message : 'Project history could not be read.';
    }
  }
  return {
    configured: isConfigured(),
    connected: Boolean(user),
    user,
    ownRepository,
    ownRepositoryMessage: ownRepository ? OWN_REPOSITORY : null,
    link: publicLink(link),
    changed,
    historyError,
    limits: { refusedBytes: REFUSED_BYTES, warnedBytes: WARNED_BYTES },
  };
}

/** What a push would send, without talking to GitHub. */
export async function previewPush(projectId) {
  if (hasOwnRepository(projectId)) throw fail(409, OWN_REPOSITORY, 'GITHUB_OWN_REPOSITORY');
  return useProjectRepository(projectId, async ({ git, checkpoint }) => {
    await checkpoint(AUTOMATIC);
    const { files, bytes, skipped, large } = await publishTree(projectId, git, { build: false });
    return { files, bytes, skipped, large };
  });
}

const cleanMessage = (message) => String(message || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, 2000);

/**
 * Push the project as it is now. `replaceRemote`: the user was told the
 * branch holds commits TexOwl did not push and chose to put the project on
 * top of them (they stay in the repository's history).
 */
export async function pushProject(projectId, { message, replaceRemote = false } = {}) {
  const token = getToken();
  if (!token) throw signedOut();
  let link = readLink(projectId);
  if (!link) throw fail(409, 'Connect this project to a GitHub repository first.', 'GITHUB_NOT_LINKED');
  if (hasOwnRepository(projectId)) throw fail(409, OWN_REPOSITORY, 'GITHUB_OWN_REPOSITORY');
  const user = signedInUser();
  const login = user?.login || 'texowl';
  const author = {
    // Git refuses a name without a letter or digit; the account name then stands in.
    name: /[\p{L}\p{N}]/u.test(user?.name || '') ? user.name : login,
    // GitHub's own private address of the account: the commit shows as theirs.
    email: user?.id ? `${user.id}+${login}@users.noreply.github.com` : `${login}@users.noreply.github.com`,
  };
  const subject = cleanMessage(message) || 'Update from TexOwl';

  assertNotPushing(projectId);
  pushing.add(projectId);
  try {
    // Only this part needs the history to stand still. The talk with GitHub
    // after it can take minutes, and History stays usable meanwhile.
    const { revision, snapshot } = await useProjectRepository(projectId, async ({ git, checkpoint }) => ({
      revision: await checkpoint({ trigger: 'pre-push', message: 'Checkpoint before pushing to GitHub' }),
      snapshot: await publishTree(projectId, git),
    }));
    if (snapshot.files === 0) throw fail(400, 'This project has no files that can be pushed.');
    const report = { files: snapshot.files, bytes: snapshot.bytes, skipped: snapshot.skipped, large: snapshot.large };

    await ensurePublishRepository(projectId);
    let remoteTip = await fetchRemoteTip(projectId, link, token);
    if (!remoteTip && link.pushed_commit) {
      const followed = await followDefaultBranch(projectId, link);
      if (followed) {
        link = followed;
        remoteTip = await fetchRemoteTip(projectId, link, token);
      }
    }

    const record = (commit) => db.prepare(`
      UPDATE github_links SET pushed_commit = ?, pushed_revision = ?, pushed_at = ? WHERE project_id = ?
    `).run(commit, revision, new Date().toISOString(), projectId);
    const done = (pushed, commit) => ({
      pushed,
      commit,
      url: `${githubWeb()}/${link.repo}`,
      commitUrl: `${githubWeb()}/${link.repo}/commit/${commit}`,
      link: publicLink(readLink(projectId)),
      ...report,
    });

    if (remoteTip) {
      if (await treeOfCommit(projectId, remoteTip) === snapshot.tree) {
        record(remoteTip); // GitHub already has exactly this
        return done(false, remoteTip);
      }
      if (remoteTip !== link.pushed_commit && !replaceRemote) {
        throw fail(409, link.pushed_commit
          ? `The branch ${link.branch} of ${link.repo} has changes that were not pushed from TexOwl.`
          : `The repository ${link.repo} already has content on its branch ${link.branch}.`, 'GITHUB_REMOTE_CHANGED');
      }
    }
    const commit = (await publishGit(projectId, [
      'commit-tree', snapshot.tree, ...(remoteTip ? ['-p', remoteTip] : []), '-m', subject,
    ], {
      env: {
        GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email,
        GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email,
      },
    })).trim();
    try {
      // No force: a branch that moved meanwhile refuses this, and the user is asked.
      await publishGit(projectId, ['push', '--no-verify', remoteUrl(link.repo), `${commit}:refs/heads/${link.branch}`], {
        env: networkEnv(token),
        url: remoteUrl(link.repo),
        timeout: NETWORK_TIMEOUT_MS,
      });
    } catch (error) {
      throw await networkFailure(error, token, link);
    }
    // Kept, so the next push sends only what changed since this one.
    await publishGit(projectId, ['update-ref', remoteRef(link), commit]);
    record(commit);
    return done(true, commit);
  } finally {
    pushing.delete(projectId);
  }
}
