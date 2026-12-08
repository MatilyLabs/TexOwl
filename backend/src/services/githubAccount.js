/**
 * "Sign in with GitHub" for the desktop app (OAuth device flow).
 *
 * The user sees a short code, enters it at github.com/login/device, and
 * TexOwl receives a token it uses for private-repository imports and for
 * pushing projects to GitHub. The token never reaches the web page.
 *
 * Storage: the token is encrypted (AES-256-GCM) into DATA_DIR/github-account.json
 * with a key the desktop shell keeps in the OS keychain (Windows Credential
 * Manager, macOS Keychain, Secret Service on Linux) and passes in
 * TEXOWL_VAULT_KEY. Without that key (running from source), the sign-in is
 * kept in memory only and lasts until TexOwl restarts.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { dataDir } from '../config/paths.js';
import { GITHUB_CLIENT_ID } from '../../../shared/constants.js';

// Read once, then remove it from the environment so compilers and Git,
// which inherit process.env, never see it.
const VAULT_HEX = process.env.TEXOWL_VAULT_KEY || '';
delete process.env.TEXOWL_VAULT_KEY;
const VAULT_KEY = /^[0-9a-f]{64}$/i.test(VAULT_HEX) ? Buffer.from(VAULT_HEX, 'hex') : null;

// Read lazily: .env (dotenv) is loaded after the modules are imported.
const clientId = () => process.env.TEXOWL_GITHUB_CLIENT_ID ?? GITHUB_CLIENT_ID ?? '';
// "repo" is the only OAuth scope that can read private repositories; it is
// also the one that allows creating a repository and pushing to it.
const SCOPE = 'repo';
const ACCOUNT_FILE = () => path.join(dataDir, 'github-account.json');
const VERIFY_EVERY_MS = 10 * 60 * 1000;
const UA = 'TexOwl';
// Tests point these at a fake GitHub on 127.0.0.1; nothing else is accepted.
const TEST_BASE = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEXOWL_TEST_GITHUB || '') ? process.env.TEXOWL_TEST_GITHUB : null;
const WEB = TEST_BASE || 'https://github.com';
const API = TEST_BASE ? `${TEST_BASE}/api` : 'https://api.github.com';

const fail = (status, message, code) => Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

let account = null; // { token, user: {login, name, avatarUrl, htmlUrl}, connectedAt }
let loaded = false;
let verifiedAt = 0;
const pending = new Map(); // id -> { deviceCode, interval, expiresAt, nextPollAt }

// ---------------------------------------------------------------- storage --

function seal(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

function unseal(box) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', VAULT_KEY, Buffer.from(box.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  const text = Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString('utf8');
  return JSON.parse(text);
}

function load() {
  if (loaded) return;
  loaded = true;
  if (!VAULT_KEY) return;
  try {
    const box = JSON.parse(fs.readFileSync(ACCOUNT_FILE(), 'utf8'));
    const value = unseal(box);
    if (value?.token && value?.user?.login) account = value;
  } catch {
    // Missing file, or sealed with another key (keychain reset): signed out.
  }
}

function save() {
  if (!VAULT_KEY) return; // memory only
  const file = ACCOUNT_FILE();
  if (!account) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(seal(account)), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// ------------------------------------------------------------------ GitHub --

async function githubForm(url, body) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw fail(503, 'TexOwl could not reach github.com. Check your internet connection.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok && !json.error) throw fail(502, `GitHub answered ${res.status}.`);
  return json;
}

async function githubApi(pathname, token) {
  let res;
  try {
    res = await fetch(`${API}${pathname}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': UA,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw fail(503, 'TexOwl could not reach GitHub. Check your internet connection.');
  }
  if (res.status === 401) throw fail(401, 'Your GitHub sign-in has expired or was revoked.', 'GITHUB_SIGNED_OUT');
  if (!res.ok) throw fail(502, `GitHub answered ${res.status}.`);
  return res.json();
}

const publicUser = (u) => ({
  login: u.login, id: u.id || null, name: u.name || null, avatarUrl: u.avatar_url || null, htmlUrl: u.html_url || null,
});

// -------------------------------------------------------------------- API --

export const isConfigured = () => Boolean(clientId());

/** Connection state for the page. `verify` re-checks the token with GitHub (cached). */
export async function getStatus({ verify = false } = {}) {
  load();
  if (account && verify && Date.now() - verifiedAt > VERIFY_EVERY_MS) {
    try {
      account.user = publicUser(await githubApi('/user', account.token));
      verifiedAt = Date.now();
      save();
    } catch (err) {
      if (err.code === 'GITHUB_SIGNED_OUT') {
        account = null;
        save();
      }
      // Offline: keep showing the last known account.
    }
  }
  return {
    configured: isConfigured(),
    connected: Boolean(account),
    user: account?.user || null,
    connectedAt: account?.connectedAt || null,
    persistent: Boolean(VAULT_KEY),
  };
}

/** Step 1: ask GitHub for a device code. */
export async function startSignIn() {
  if (!isConfigured()) throw fail(501, 'GitHub sign-in is not set up in this copy of TexOwl.', 'GITHUB_NOT_CONFIGURED');
  const r = await githubForm(`${WEB}/login/device/code`, { client_id: clientId(), scope: SCOPE });
  if (r.error || !r.device_code) {
    throw fail(502, r.error_description || 'GitHub did not start the sign-in. Is device flow enabled for the TexOwl OAuth app?');
  }
  for (const [key, flow] of pending) if (flow.expiresAt < Date.now()) pending.delete(key);
  const id = crypto.randomUUID();
  const interval = Math.max(5, Number(r.interval) || 5);
  pending.set(id, {
    deviceCode: r.device_code,
    interval,
    expiresAt: Date.now() + (Number(r.expires_in) || 900) * 1000,
    nextPollAt: 0,
  });
  return {
    id,
    userCode: r.user_code,
    verificationUri: r.verification_uri || 'https://github.com/login/device',
    interval,
    expiresIn: Number(r.expires_in) || 900,
  };
}

/** Step 2: called by the page every few seconds until the user has approved. */
export async function pollSignIn(id) {
  const flow = pending.get(id);
  if (!flow) return { state: 'expired' };
  if (Date.now() > flow.expiresAt) {
    pending.delete(id);
    return { state: 'expired' };
  }
  // Never poll GitHub faster than it allows, however often the page asks.
  if (Date.now() < flow.nextPollAt) return { state: 'pending', interval: flow.interval };
  flow.nextPollAt = Date.now() + flow.interval * 1000;

  const r = await githubForm(`${WEB}/login/oauth/access_token`, {
    client_id: clientId(),
    device_code: flow.deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  if (r.access_token) {
    pending.delete(id);
    const user = publicUser(await githubApi('/user', r.access_token));
    account = { token: r.access_token, user, connectedAt: new Date().toISOString() };
    verifiedAt = Date.now();
    loaded = true;
    save();
    return { state: 'connected', user };
  }
  switch (r.error) {
    case 'authorization_pending':
      return { state: 'pending', interval: flow.interval };
    case 'slow_down':
      flow.interval = Number(r.interval) || flow.interval + 5;
      flow.nextPollAt = Date.now() + flow.interval * 1000;
      return { state: 'pending', interval: flow.interval };
    case 'access_denied':
      pending.delete(id);
      return { state: 'denied' };
    case 'expired_token':
      pending.delete(id);
      return { state: 'expired' };
    default:
      pending.delete(id);
      throw fail(502, r.error_description || 'GitHub sign-in failed.');
  }
}

export function cancelSignIn(id) {
  pending.delete(id);
}

/** Forget the token on this computer (it stays valid at GitHub until revoked there). */
export function disconnect() {
  load();
  account = null;
  verifiedAt = 0;
  save();
}

/** The stored token, for Git downloads from github.com. Never sent to the page. */
export function getToken() {
  load();
  return account?.token || null;
}

/** The signed-in account as the page may see it, or null. */
export function signedInUser() {
  load();
  return account?.user || null;
}

/** Where GitHub's pages are (the fake GitHub in tests). */
export const githubWeb = () => WEB;

/**
 * One call to GitHub's API as the signed-in user. Returns { ok, status, data }
 * for the caller to judge; a sign-in GitHub no longer accepts is forgotten.
 */
export async function githubRequest(pathname, { method = 'GET', body } = {}) {
  const token = getToken();
  if (!token) throw fail(401, 'Connect your GitHub account first.', 'GITHUB_SIGNED_OUT');
  let res;
  try {
    res = await fetch(`${API}${pathname}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': UA,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw fail(503, 'TexOwl could not reach GitHub. Check your internet connection.');
  }
  if (res.status === 401) {
    disconnect();
    throw fail(401, 'Your GitHub sign-in has expired or was revoked.', 'GITHUB_SIGNED_OUT');
  }
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
}

/** The user's repositories, most recently pushed first. */
export async function listRepositories() {
  const token = getToken();
  if (!token) throw fail(401, 'Connect your GitHub account first.', 'GITHUB_SIGNED_OUT');
  try {
    const repos = await githubApi('/user/repos?sort=pushed&per_page=50&affiliation=owner,collaborator,organization_member', token);
    return repos.map((r) => ({
      fullName: r.full_name,
      private: Boolean(r.private),
      url: r.html_url,
      defaultBranch: r.default_branch,
      description: r.description || null,
      pushedAt: r.pushed_at,
      language: r.language || null,
    }));
  } catch (err) {
    if (err.code === 'GITHUB_SIGNED_OUT') disconnect();
    throw err;
  }
}
