import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowDownToLine, Cloud, CloudOff, FolderOpen, Loader2, RefreshCw, Undo2,
} from 'lucide-react';
import {
  errorMessage, getProjectSync, openSyncFolder, providerLabel, resolveSyncChanges, syncProjectNow, timeAgo,
} from './syncApi.js';

const CHANGE_LABEL = { modified: 'edited', added: 'new', deleted: 'deleted' };

function Toggle({ checked, onChange, disabled }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-line'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

/**
 * Cloud sync for the open project: a cloud button in the editor header with
 * its own menu (status, folder, outside edits to import).
 */
export default function SyncMenu({ projectId }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const ref = useRef(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await getProjectSync(projectId));
    } catch { /* backend restarting: keep the last status */ }
  }, [projectId]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!open) return undefined;
    refresh();
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open, refresh]);

  const act = async (name, fn) => {
    setBusy(name); setError(null);
    try {
      const next = await fn();
      if (next && 'pending' in next) setStatus(next);
      return next;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (paths, action) => {
    const result = await act(`${action}:${paths.join('|')}`, () => resolveSyncChanges(projectId, paths, action));
    if (result && action === 'import') window.dispatchEvent(new CustomEvent('texowl:project-files-changed'));
    if (result?.skipped?.length) setError(`Not imported: ${result.skipped.map((s) => `${s.path} (${s.reason})`).join('; ')}`);
  };

  const pending = status?.pending || [];
  const on = status?.configured && status?.enabled;
  const state = !status ? 'loading'
    : !status.configured ? 'off'
      : !status.enabled ? 'paused'
        : status.syncing || busy === 'sync' ? 'syncing'
          : status.error ? 'error'
            : pending.length ? 'pending' : 'ok';

  const DOT = { ok: 'bg-good', pending: 'bg-warn', error: 'bg-danger', syncing: 'bg-accent animate-pulse' };
  const TITLE = {
    loading: 'Cloud sync',
    off: 'Cloud sync is not set up',
    paused: 'Cloud sync is off for this project',
    syncing: 'Syncing…',
    error: `Sync problem: ${status?.error}`,
    pending: `${pending.length} change${pending.length === 1 ? '' : 's'} made outside TexOwl`,
    ok: `Synced to ${providerLabel(status?.provider)} ${timeAgo(status?.lastSyncedAt)}`,
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title={TITLE[state]}
        aria-label={TITLE[state]}
        aria-expanded={open}
        className={`relative flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold transition-colors hover:bg-sel ${open ? 'bg-sel text-ink' : 'text-muted hover:text-ink'}`}
      >
        {state === 'off' || state === 'paused' ? <CloudOff size={16} /> : <Cloud size={16} />}
        {DOT[state] && <span className={`absolute left-[22px] top-[7px] h-2 w-2 rounded-full ring-2 ring-chrome ${DOT[state]}`} />}
        <span className="hidden lg:inline">
          {state === 'pending' ? `${pending.length} to review` : state === 'syncing' ? 'Syncing' : state === 'ok' ? 'Synced' : state === 'error' ? 'Sync issue' : 'Sync'}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-[22rem] rounded-xl border border-line bg-panel shadow-2xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 pt-4 pb-3">
            <div>
              <p className="text-sm font-bold text-ink">Cloud sync</p>
              <p className="text-xs text-muted">{status?.configured ? `To ${providerLabel(status.provider)}` : 'Not set up'}</p>
            </div>
            {status?.configured && (
              <Toggle
                checked={Boolean(status.enabled)}
                disabled={Boolean(busy)}
                onChange={(enabled) => act('toggle', () => syncProjectNow(projectId, { enabled }))}
              />
            )}
          </div>

          {!status?.configured ? (
            <div className="px-4 pb-4 space-y-3">
              <p className="text-sm text-muted">Keep a readable copy of every project in OneDrive, Google Drive, Dropbox, Box or any folder. Their desktop apps do the uploading.</p>
              <button onClick={() => navigate('/app/sync')} className="w-full rounded-lg bg-accent py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hi">
                Set up cloud sync
              </button>
            </div>
          ) : !status.enabled ? (
            <p className="px-4 pb-4 text-sm text-muted">This project is not synced. Turn the switch on to keep a copy in {providerLabel(status.provider)}.</p>
          ) : (
            <div className="space-y-3 px-4 pb-4">
              <div className="flex items-center gap-2 text-xs">
                {state === 'syncing' && <><Loader2 size={13} className="animate-spin text-accent" /><span className="text-ink">Syncing…</span></>}
                {state === 'ok' && <><span className="h-2 w-2 rounded-full bg-good" /><span className="text-ink">Synced {timeAgo(status.lastSyncedAt)}</span></>}
                {state === 'pending' && <><span className="h-2 w-2 rounded-full bg-warn" /><span className="text-ink">Synced {timeAgo(status.lastSyncedAt)}, with changes to review</span></>}
                {state === 'error' && <><AlertTriangle size={13} className="text-danger" /><span className="text-danger">{status.error}</span></>}
              </div>

              {status.folder && (
                <div className="flex items-center gap-2 rounded-lg border border-line bg-well px-3 py-2">
                  <span className="flex-1 truncate font-mono text-[11px] text-muted" title={status.folder}>{status.folder}</span>
                  <button onClick={() => act('open', () => openSyncFolder(projectId))} title="Open folder" className="text-muted hover:text-ink">
                    <FolderOpen size={14} />
                  </button>
                </div>
              )}

              {pending.length > 0 && (
                <div className="rounded-lg border border-warn/40 bg-warn/5">
                  <p className="px-3 pt-2.5 text-xs font-semibold text-ink">
                    {pending.length} change{pending.length === 1 ? '' : 's'} made outside TexOwl
                  </p>
                  <ul className="max-h-48 overflow-y-auto px-3 py-2 space-y-1.5">
                    {pending.map((p) => (
                      <li key={p.path} className="flex items-center gap-2 text-xs">
                        <span className="flex-1 min-w-0 truncate font-mono text-ink" title={p.path}>{p.path}</span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${p.conflict ? 'bg-danger/15 text-danger' : 'bg-sel text-muted'}`}>
                          {p.conflict ? 'edited in both' : CHANGE_LABEL[p.change]}
                        </span>
                        <button onClick={() => resolve([p.path], 'import')} disabled={Boolean(busy)} title="Use the folder version" className="text-muted hover:text-accent disabled:opacity-40">
                          <ArrowDownToLine size={13} />
                        </button>
                        <button onClick={() => resolve([p.path], 'keep')} disabled={Boolean(busy)} title="Keep the TexOwl version" className="text-muted hover:text-ink disabled:opacity-40">
                          <Undo2 size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2 border-t border-warn/30 px-3 py-2">
                    <button
                      onClick={() => resolve(pending.map((p) => p.path), 'import')}
                      disabled={Boolean(busy)}
                      className="flex-1 rounded-md bg-accent py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hi disabled:opacity-50"
                    >
                      Import all
                    </button>
                    <button
                      onClick={() => resolve(pending.map((p) => p.path), 'keep')}
                      disabled={Boolean(busy)}
                      className="flex-1 rounded-md border border-line py-1.5 text-xs font-semibold text-ink hover:bg-sel disabled:opacity-50"
                    >
                      Keep TexOwl versions
                    </button>
                  </div>
                  <p className="px-3 pb-2.5 text-[11px] text-muted">
                    Imports are saved in History. Replaced folder copies go to .texowl/replaced. Nothing is lost either way.
                  </p>
                </div>
              )}

              <button
                onClick={() => act('sync', () => syncProjectNow(projectId))}
                disabled={Boolean(busy)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink disabled:opacity-50"
              >
                <RefreshCw size={12} className={busy === 'sync' ? 'animate-spin' : ''} /> Sync now
              </button>
            </div>
          )}

          {error && <p className="px-4 pb-3 text-xs text-danger">{error}</p>}
          <button onClick={() => navigate('/app/sync')} className="w-full border-t border-line px-4 py-2.5 text-left text-xs font-semibold text-muted hover:bg-sel hover:text-ink">
            All projects and sync settings…
          </button>
        </div>
      )}
    </div>
  );
}
