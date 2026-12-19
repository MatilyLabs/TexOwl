/**
 * Features of the TexOwl desktop app (native folder dialog, updates).
 *
 * In the desktop app the page can call a few commands of the app itself;
 * when TexOwl runs in a normal browser (npm start) these return null and
 * the page falls back to typing a path or opening GitHub.
 */

/* global __APP_VERSION__ */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
export const REPO_URL = 'https://github.com/MatilyLabs/TexOwl';
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const BUG_URL = `${REPO_URL}/issues/new?labels=bug&title=${encodeURIComponent('Bug: ')}`;
export const FEATURE_URL = `${REPO_URL}/issues/new?labels=enhancement&title=${encodeURIComponent('Feature request: ')}`;

const core = () => (typeof window !== 'undefined' ? window.__TAURI__?.core : null);

export const isDesktop = () => Boolean(core()?.invoke);

const invoke = (command, args) => core().invoke(command, args);

/** Native "choose folder" dialog. Returns the path, or null if cancelled / not available. */
export async function pickFolder({ title, start } = {}) {
  if (!isDesktop()) return null;
  return invoke('pick_folder', { title: title || null, start: start || null });
}

/** Native "open file" dialog for .tex files. Returns the path, or null. */
export async function pickTexFile() {
  if (!isDesktop()) return null;
  return invoke('pick_tex_file');
}

/** .tex files opened with TexOwl (double-click, "Open with") not yet handled. */
export async function takeOpenedFiles() {
  if (!isDesktop()) return [];
  try { return (await invoke('take_opened_files')) || []; } catch { return []; }
}

/** Windows: Settings > Default apps at TexOwl's page. Throws elsewhere. */
export async function openDefaultAppsSettings() {
  return invoke('open_default_apps_settings');
}

/** Windows: is TexOwl the app a .tex file opens with? "default", "other" or "unknown". */
export async function getTexDefaultState() {
  if (!isDesktop()) return 'unknown';
  try { return (await invoke('tex_default_state')) || 'unknown'; } catch { return 'unknown'; }
}

/** { version, platform, arch, updater } in the desktop app; null in a browser. */
export async function getAppInfo() {
  if (!isDesktop()) return null;
  try { return await invoke('app_info'); } catch { return null; }
}

/** Compare dotted versions: 1 if a > b, -1 if a < b, 0 if equal. */
export function compareVersions(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

/**
 * Is a newer TexOwl available?
 * -> { available, version, notes, canInstall, url }
 * The desktop app asks its signed updater; a browser asks GitHub.
 */
export async function checkForUpdate() {
  if (isDesktop()) {
    const info = await invoke('check_update');
    if (info.configured) {
      return { available: info.available, version: info.version, notes: info.notes, canInstall: info.available, url: RELEASES_URL };
    }
  }
  const resp = await fetch('https://api.github.com/repos/MatilyLabs/TexOwl/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (resp.status === 404) return { available: false, version: null, notes: null, canInstall: false, url: RELEASES_URL };
  if (!resp.ok) throw new Error(`GitHub answered ${resp.status}`);
  const release = await resp.json();
  const latest = String(release.tag_name || '').replace(/^v/, '');
  return {
    available: Boolean(latest) && compareVersions(latest, APP_VERSION) > 0,
    version: latest || null,
    notes: release.body || null,
    canInstall: false,
    url: release.html_url || RELEASES_URL,
  };
}

/** Download and install the update, then restart (desktop app only). */
export async function installUpdate() {
  return invoke('install_update');
}

/** Open a web page in the user's browser (the desktop app hands new windows to it). */
export function openExternal(url) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

let reportDownloadError = null;

/** Who shows a failed download; the dialog provider registers itself. */
export function onDownloadError(handler) {
  reportDownloadError = handler;
  return () => {
    if (reportDownloadError === handler) reportDownloadError = null;
  };
}

/**
 * Save a file from the backend. In the desktop app this opens the system's
 * "Save as" window, so the user chooses the folder and the name; it resolves
 * to the saved path, or null when they cancel or it failed (the failure is
 * shown in a dialog). In a browser it is a normal download (a link with
 * `download`, which stays in this window).
 */
export async function downloadFile(url) {
  if (isDesktop()) {
    try {
      return await invoke('save_download', { url });
    } catch (error) {
      const message = String(error?.message || error || '');
      // Only an app without the command falls back to a plain download.
      // A real failure (file open elsewhere, nothing compiled yet) is
      // reported: a copy quietly landing in Downloads would hide it.
      if (!/not found|not allowed/i.test(message)) {
        reportDownloadError?.(message || 'The file could not be saved.');
        return null;
      }
    }
  }
  const link = document.createElement('a');
  link.href = url;
  link.download = '';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  return null;
}
