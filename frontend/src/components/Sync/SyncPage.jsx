import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Cloud, CloudOff, FolderOpen, HardDrive, Loader2, RefreshCw,
} from 'lucide-react';
import { useDialog } from '../Common/DialogProvider.jsx';
import { isDesktop, pickFolder } from '../../services/desktop.js';
import {
  PROVIDER_TINT, disconnectSync, providerLabel, errorMessage, getSyncOverview, openSyncFolder, saveSyncSettings,
  syncAll, syncProjectNow, timeAgo,
} from './syncApi.js';

function Switch({ checked, onChange, disabled, label }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 flex-shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-line'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

function LocationPicker({ detected, current, onSave, saving }) {
  const [custom, setCustom] = useState(current || '');
  const [selected, setSelected] = useState(current || detected.find((d) => d.id !== 'local')?.suggested || '');
  const chosen = selected === '__custom' ? custom : selected;
  const desktop = isDesktop();

  // Desktop app: the system's folder dialog instead of typing a path.
  const browse = async () => {
    const picked = await pickFolder({ title: 'Choose the folder to sync TexOwl projects into', start: custom || undefined });
    if (picked) {
      setCustom(picked);
      setSelected('__custom');
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        {detected.map((d) => (
          <button
            key={d.suggested}
            onClick={() => setSelected(d.suggested)}
            className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${selected === d.suggested ? 'border-accent bg-accent/10 ring-1 ring-accent' : 'border-line hover:bg-sel'}`}
          >
            <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-well" style={{ color: PROVIDER_TINT[d.id] }}>
              {d.id === 'local' ? <HardDrive size={16} /> : <Cloud size={16} />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{d.name}</span>
              <span className="block truncate font-mono text-[11px] text-muted" title={d.suggested}>{d.suggested}</span>
            </span>
          </button>
        ))}
        <button
          onClick={() => { setSelected('__custom'); if (desktop && !custom) browse(); }}
          className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${selected === '__custom' ? 'border-accent bg-accent/10 ring-1 ring-accent' : 'border-line hover:bg-sel'}`}
        >
          <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-well text-muted"><FolderOpen size={16} /></span>
          <span>
            <span className="block text-sm font-semibold text-ink">Another folder</span>
            <span className="block truncate font-mono text-[11px] text-muted" title={custom || undefined}>{custom || (desktop ? 'Browse… any synced or network folder' : 'Any synced or network folder')}</span>
          </span>
        </button>
      </div>
      {selected === '__custom' && (
        <div className="flex gap-2">
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="C:\Users\you\Box\TexOwl"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-lg border border-line bg-well px-3 py-2 font-mono text-sm text-ink outline-none focus:border-accent focus:ring-1 focus:ring-accent"
          />
          {desktop && (
            <button
              onClick={browse}
              className="inline-flex flex-shrink-0 items-center gap-2 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink hover:bg-sel"
            >
              <FolderOpen size={14} /> Browse…
            </button>
          )}
        </div>
      )}
      {detected.every((d) => d.id === 'local') && (
        <p className="text-xs text-muted">No cloud app was found. Install the OneDrive, Google Drive, Dropbox or Box desktop app, then come back, or pick any folder.</p>
      )}
      <button
        onClick={() => onSave(chosen)}
        disabled={!chosen || saving}
        className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hi disabled:opacity-50"
      >
        {saving && <Loader2 size={14} className="animate-spin" />} {current ? 'Move sync to this folder' : 'Start syncing here'}
      </button>
    </div>
  );
}

export default function SyncPage() {
  const navigate = useNavigate();
  const dialog = useDialog();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [changing, setChanging] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getSyncOverview());
      setError(null);
    } catch (err) {
      setError(errorMessage(err, 'Could not reach the TexOwl backend.'));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000); // the first sync fills folders in the background
    return () => clearInterval(t);
  }, [load]);

  const run = async (name, fn) => {
    setBusy(name); setError(null);
    try { await fn(); await load(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  };

  const settings = data?.settings;
  const configured = Boolean(settings?.root);

  const saveRoot = (root) => run('root', async () => {
    if (configured && root !== settings.root) {
      const ok = await dialog.confirm({
        title: 'Move cloud sync?',
        message: `Projects will be copied to ${root}. The current folder ${settings.root} is left as it is.`,
        confirmLabel: 'Move',
      });
      if (!ok) return;
    }
    await saveSyncSettings({ root });
    setChanging(false);
  });

  const disconnect = () => run('disconnect', async () => {
    const ok = await dialog.confirm({
      title: 'Stop cloud sync?',
      message: `TexOwl stops updating ${settings.root}. The folder and everything in it stay where they are.`,
      confirmLabel: 'Stop syncing',
    });
    if (ok) await disconnectSync();
  });

  return (
    <div className="space-y-6">
        {!data && !error && (
          <div className="flex items-center gap-3 text-muted"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        )}

        {data && (
          <>
            <section className="rounded-2xl border border-line bg-panel p-6">
              <div className="flex items-start gap-4">
                <span
                  className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl ${configured ? 'bg-good/10 text-good' : 'bg-sel text-muted'}`}
                >
                  {configured ? <Cloud size={22} /> : <CloudOff size={22} />}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-bold">{configured ? `Syncing to ${providerLabel(settings.provider)}` : 'Keep your projects in the cloud'}</h2>
                  <p className="mt-1 text-sm text-muted">
                    {configured
                      ? 'Each project has a readable folder here, named after the project, with its source, the latest PDF and its full history in one file.'
                      : 'Pick a folder that your OneDrive, Google Drive, Dropbox or Box app keeps in sync. TexOwl keeps a readable copy of each project there and their app uploads it. No account or password is needed in TexOwl.'}
                  </p>
                  {configured && (
                    <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-well px-3 py-2">
                      <span className="flex-1 truncate font-mono text-xs text-ink" title={settings.root}>{settings.root}</span>
                    </div>
                  )}
                </div>
              </div>

              {(!configured || changing) ? (
                <div className="mt-6 border-t border-line pt-6">
                  <LocationPicker detected={data.detected} current={settings.root} onSave={saveRoot} saving={busy === 'root'} />
                  {changing && <button onClick={() => setChanging(false)} className="mt-3 text-xs text-muted hover:text-ink">Cancel</button>}
                </div>
              ) : (
                <div className="mt-5 flex flex-wrap gap-2">
                  <button onClick={() => run('all', syncAll)} disabled={Boolean(busy)} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hi disabled:opacity-50">
                    <RefreshCw size={12} className={busy === 'all' ? 'animate-spin' : ''} /> Sync all now
                  </button>
                  <button onClick={() => setChanging(true)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink hover:bg-sel">Change folder</button>
                  <button onClick={disconnect} disabled={Boolean(busy)} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-muted hover:text-danger">Stop syncing</button>
                </div>
              )}
            </section>

            {configured && (
              <section className="divide-y divide-line rounded-2xl border border-line bg-panel">
                {[
                  ['newProjects', 'Sync new projects automatically', 'Projects you create from now on are synced without asking.'],
                  ['includePdf', 'Include the compiled PDF', 'Handy for reading or sharing from your phone.'],
                  ['includeHistory', 'Include the version history', 'One file per project (.texowl/history.bundle) that can restore every saved version.'],
                ].map(([key, title, hint]) => (
                  <div key={key} className="flex items-center gap-4 p-4">
                    <div className="flex-1">
                      <p className="text-sm font-semibold text-ink">{title}</p>
                      <p className="text-xs text-muted">{hint}</p>
                    </div>
                    <Switch label={title} checked={settings[key]} disabled={Boolean(busy)} onChange={(v) => run(key, () => saveSyncSettings({ [key]: v }))} />
                  </div>
                ))}
              </section>
            )}

            {configured && (
              <section className="rounded-2xl border border-line bg-panel">
                <h3 className="px-5 pt-5 pb-3 text-base font-bold">Projects</h3>
                <ul className="divide-y divide-line">
                  {data.projects.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 px-5 py-3">
                      <div className="min-w-0 flex-1">
                        <button onClick={() => navigate(`/app/editor/${p.id}`)} className="truncate text-sm font-semibold text-ink hover:text-accent">{p.name}</button>
                        <p className="flex items-center gap-1.5 text-xs text-muted">
                          {!p.enabled ? 'Not synced'
                            : p.syncing ? <><Loader2 size={11} className="animate-spin" /> Syncing…</>
                              : p.error ? <><AlertTriangle size={11} className="text-danger" /> <span className="truncate text-danger">{p.error}</span></>
                                : p.lastSyncedAt ? <><CheckCircle2 size={11} className="text-good" /> Synced {timeAgo(p.lastSyncedAt)}</>
                                  : 'Waiting for the first sync'}
                        </p>
                      </div>
                      {p.enabled && p.folder && (
                        <button onClick={() => run(`open-${p.id}`, () => openSyncFolder(p.id))} title="Open folder" className="p-1.5 text-muted hover:text-ink">
                          <FolderOpen size={15} />
                        </button>
                      )}
                      <Switch label={`Sync ${p.name}`} checked={p.enabled} disabled={Boolean(busy)} onChange={(v) => run(`p-${p.id}`, () => syncProjectNow(p.id, { enabled: v }))} />
                    </li>
                  ))}
                  {data.projects.length === 0 && <li className="px-5 py-4 text-sm text-muted">No projects yet.</li>}
                </ul>
              </section>
            )}

            <p className="text-center text-xs text-muted">
              Edits made in the folder (on another computer or in the cloud's web page) are never overwritten: TexOwl asks before importing them.
            </p>
          </>
        )}
      {error && <p className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{error}</p>}
    </div>
  );
}
