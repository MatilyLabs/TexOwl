/**
 * Find the folders that cloud storage desktop apps keep in sync.
 * TexOwl syncs into one of these; the provider's own app does the upload,
 * so TexOwl needs no account, password or API access.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

const isDir = (p) => {
  try { return Boolean(p) && fs.statSync(p).isDirectory(); } catch { return false; }
};

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/**
 * @returns {{id, name, path, suggested}[]} existing folders only;
 *   `suggested` is where TexOwl would keep projects (path/TexOwl)
 */
export function detectCloudFolders({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const found = [];
  const add = (id, name, dir) => {
    if (!isDir(dir)) return;
    const resolved = path.resolve(dir);
    if (found.some((f) => f.path.toLowerCase() === resolved.toLowerCase())) return;
    found.push({ id, name, path: resolved, suggested: path.join(resolved, 'TexOwl') });
  };

  // OneDrive (personal and work/school)
  add('onedrive', 'OneDrive', env.OneDriveConsumer);
  add('onedrive-business', 'OneDrive (work or school)', env.OneDriveCommercial);
  add('onedrive', 'OneDrive', env.OneDrive);

  // Dropbox writes its folder locations to info.json
  for (const base of [env.APPDATA, env.LOCALAPPDATA, path.join(home, '.dropbox')].filter(Boolean)) {
    const info = readJson(path.join(base, platform === 'win32' && base !== path.join(home, '.dropbox') ? 'Dropbox' : '', 'info.json'));
    if (info?.personal?.path) add('dropbox', 'Dropbox', info.personal.path);
    if (info?.business?.path) add('dropbox-business', 'Dropbox (business)', info.business.path);
  }

  if (platform === 'win32') {
    // Google Drive for desktop mounts a virtual drive (G: by default)
    for (const letter of 'GHIJKLMNOPQRSTUVWXYZ') {
      add('gdrive', 'Google Drive', `${letter}:\\My Drive`);
    }
    add('box', 'Box', path.join(home, 'Box'));
    add('icloud', 'iCloud Drive', path.join(home, 'iCloudDrive'));
  } else if (platform === 'darwin') {
    const cloudStorage = path.join(home, 'Library', 'CloudStorage');
    let entries = [];
    try { entries = fs.readdirSync(cloudStorage); } catch { /* none */ }
    for (const e of entries) {
      const full = path.join(cloudStorage, e);
      if (e.startsWith('OneDrive')) add('onedrive', e.includes('-') ? `OneDrive (${e.split('-').slice(1).join('-')})` : 'OneDrive', full);
      else if (e.startsWith('GoogleDrive')) add('gdrive', 'Google Drive', path.join(full, 'My Drive'));
      else if (e.startsWith('Dropbox')) add('dropbox', 'Dropbox', full);
      else if (e.startsWith('Box')) add('box', 'Box', full);
    }
    add('icloud', 'iCloud Drive', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
  }

  add('onedrive', 'OneDrive', path.join(home, 'OneDrive'));
  add('gdrive', 'Google Drive', path.join(home, 'Google Drive'));
  add('dropbox', 'Dropbox', path.join(home, 'Dropbox'));
  add('box', 'Box', path.join(home, 'Box'));
  // Not a cloud: a plain local folder, still useful as a readable backup
  add('local', 'Documents (this computer only)', path.join(home, 'Documents'));
  return found;
}

/** Label a chosen folder with the provider it belongs to, if any. */
export function providerFor(folder, detected = detectCloudFolders()) {
  const lower = path.resolve(folder).toLowerCase();
  const match = detected
    .filter((d) => lower === d.path.toLowerCase() || lower.startsWith(d.path.toLowerCase() + path.sep))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return match ? { id: match.id, name: match.name } : { id: 'folder', name: 'Folder' };
}
