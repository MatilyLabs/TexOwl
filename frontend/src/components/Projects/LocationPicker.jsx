import React, { useState } from 'react';
import { FolderOpen, HardDrive } from 'lucide-react';
import { isDesktop, pickFolder } from '../../services/desktop.js';

const LAST_FOLDER_KEY = 'texowl-last-project-folder';

/** Same idea as the server's folder naming: a name valid on every system. */
const folderName = (name) => String(name || '')
  .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/[. ]+$/, '')
  .slice(0, 80) || 'Untitled project';

export function rememberedFolder() {
  try { return localStorage.getItem(LAST_FOLDER_KEY) || ''; } catch { return ''; }
}

/**
 * Where a new project is saved: TexOwl's own projects folder (default), or a
 * folder the user picks. The project gets its own sub-folder there, named
 * after it, and its files stay in that folder.
 *
 * value: null for TexOwl's folder, or the chosen parent folder.
 */
export default function LocationPicker({ value, onChange, projectName }) {
  const desktop = isDesktop();
  const [typed, setTyped] = useState(value || rememberedFolder());
  const custom = value !== null && value !== undefined;
  const sep = (value || typed).includes('\\') ? '\\' : '/';

  const choose = async () => {
    if (!desktop) {
      onChange(typed || '');
      return;
    }
    const picked = await pickFolder({ title: 'Choose where to save the project', start: value || rememberedFolder() || undefined });
    if (picked) {
      try { localStorage.setItem(LAST_FOLDER_KEY, picked); } catch { /* ignore */ }
      onChange(picked);
    }
  };

  const option = (active) => `flex w-full items-start gap-3 rounded-2xl border-2 p-4 text-left transition-all ${active ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:border-muted'}`;

  return (
    <div>
      <label className="block text-sm font-bold text-ink mb-3 uppercase tracking-wider pl-1">Save in</label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => onChange(null)} className={option(!custom)}>
          <HardDrive size={18} className={`mt-0.5 flex-shrink-0 ${!custom ? 'text-accent' : 'text-muted'}`} />
          <span>
            <span className="block text-sm font-bold text-ink">TexOwl projects</span>
            <span className="mt-0.5 block text-xs text-muted">Saved automatically. Cloud sync can keep a copy in your Dropbox or OneDrive.</span>
          </span>
        </button>
        <button type="button" onClick={choose} className={option(custom)}>
          <FolderOpen size={18} className={`mt-0.5 flex-shrink-0 ${custom ? 'text-accent' : 'text-muted'}`} />
          <span className="min-w-0">
            <span className="block text-sm font-bold text-ink">A folder I choose</span>
            <span className="mt-0.5 block truncate text-xs text-muted">
              {custom && value ? value : desktop ? 'Browse… (any folder, including Dropbox or OneDrive)' : 'Type a folder path below'}
            </span>
          </span>
        </button>
      </div>

      {custom && !desktop && (
        <input
          type="text"
          value={typed}
          onChange={(e) => { setTyped(e.target.value); onChange(e.target.value); }}
          placeholder="C:\Users\you\Documents\Papers"
          spellCheck={false}
          className="mt-3 w-full bg-panel border border-line rounded-xl px-4 py-2.5 font-mono text-xs text-ink placeholder-muted outline-none focus:border-accent"
        />
      )}

      {custom && value && (
        <p className="mt-2 pl-1 text-xs text-muted">
          The project's files will be in{' '}
          <span className="font-mono text-ink">{value.replace(/[\\/]+$/, '')}{sep}{folderName(projectName)}</span>
          {desktop && (
            <button type="button" onClick={choose} className="ml-2 font-semibold text-accent hover:underline">Change…</button>
          )}
        </p>
      )}
    </div>
  );
}
