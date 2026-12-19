import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CloudUpload,
  Download,
  FileText,
  GitCommitHorizontal,
  GitCompare,
  Github,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import api from '../../services/api.js';
import { useDialog } from '../Common/DialogProvider.jsx';
import { GITHUB_PUSH_EVENT } from '../../services/github.js';
import { downloadFile } from '../../services/desktop.js';

const statusLabel = { A: 'Added', M: 'Modified', D: 'Deleted', R: 'Renamed', C: 'Copied' };

function relativeTime(value) {
  const date = new Date(value);
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const ranges = [
    ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800],
    ['day', 86_400], ['hour', 3_600], ['minute', 60],
  ];
  for (const [unit, size] of ranges) {
    if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

function PatchViewer({ viewer, onClose }) {
  if (!viewer) return null;
  return (
    <div className="fixed inset-0 z-[230] flex items-center justify-center p-5" role="presentation">
      <div className="absolute inset-0 bg-well/85 backdrop-blur-sm" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-viewer-title"
        className="relative flex h-[min(78vh,760px)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl"
      >
        <header className="flex items-center gap-3 border-b border-line px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent">
            {viewer.kind === 'diff' ? <GitCompare size={18} /> : <FileText size={18} />}
          </div>
          <div className="min-w-0">
            <h2 id="history-viewer-title" className="truncate text-sm font-bold text-ink">{viewer.title}</h2>
            <p className="text-xs text-muted">Read-only project history</p>
          </div>
          <button onClick={onClose} className="ml-auto rounded-lg p-2 text-muted hover:bg-sel hover:text-ink" title="Close">
            <X size={17} />
          </button>
        </header>
        <pre className="flex-1 overflow-auto bg-well p-5 font-mono text-xs leading-5 text-ink">
          {(viewer.content || 'No changes between this version and the current project.').split('\n').map((line, index) => (
            <div
              key={`${index}-${line.slice(0, 20)}`}
              className={viewer.kind === 'diff'
                ? line.startsWith('+') && !line.startsWith('+++')
                  ? 'bg-accent/10 text-accent'
                  : line.startsWith('-') && !line.startsWith('---')
                    ? 'bg-danger/10 text-danger'
                    : line.startsWith('@@') ? 'text-muted' : ''
                : ''}
            >{line || ' '}</div>
          ))}
        </pre>
      </section>
    </div>
  );
}

export default function HistoryPanel({ projectId, onBeforeRestore, onRestored }) {
  const dialog = useDialog();
  const [revisions, setRevisions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [storeState, setStoreState] = useState(null);
  const [viewer, setViewer] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [historyResponse, stateResponse] = await Promise.all([
        api.get(`/projects/${projectId}/history`, { params: { limit: 75 } }),
        api.get(`/projects/${projectId}/history/state`),
      ]);
      const next = historyResponse.data.data || [];
      setRevisions(next);
      setStoreState(stateResponse.data.data);
      setSelectedId((current) => next.some((revision) => revision.id === current) ? current : next[0]?.id || null);
    } catch (error) {
      await dialog.alert({
        title: 'History could not be opened',
        message: error.response?.data?.message || 'Git history is unavailable. Check that Git is installed and restart TexOwl.',
        tone: 'danger',
      });
    } finally {
      setLoading(false);
    }
  }, [dialog, projectId]);

  useEffect(() => { load(); }, [load]);

  const visibleRevisions = useMemo(
    () => filter === 'named' ? revisions.filter((revision) => revision.label) : revisions,
    [filter, revisions],
  );
  const selected = revisions.find((revision) => revision.id === selectedId) || null;

  const createVersion = async () => {
    const label = await dialog.prompt({
      title: 'Name the current version',
      message: 'Named versions are pinned in the project timeline and make important milestones easy to find.',
      label: 'Version name',
      placeholder: 'Before supervisor review',
      confirmLabel: 'Create version',
      validate: (value) => value.length > 100 ? 'Use 100 characters or fewer.' : null,
    });
    if (!label) return;
    setBusy(true);
    try {
      // Text typed just now is written first, so the named version holds it.
      await onBeforeRestore?.();
      await api.post(`/projects/${projectId}/history/checkpoints`, { label });
      await load();
    } catch (error) {
      await dialog.alert({ title: 'Version not created', message: error.response?.data?.message || 'TexOwl could not create this version.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const openFile = async (revision, filePath) => {
    setBusy(true);
    try {
      const response = await api.get(`/projects/${projectId}/history/${revision.id}/file`, { params: { path: filePath } });
      setViewer({ kind: 'file', title: `${filePath} at ${revision.shortId}`, content: response.data.data.content });
    } catch (error) {
      await dialog.alert({
        title: 'Historical file cannot be previewed',
        message: error.response?.data?.message || 'Binary files can be restored or downloaded but are not shown as source.',
      });
    } finally {
      setBusy(false);
    }
  };

  const compare = async (revision, filePath = null) => {
    setBusy(true);
    try {
      const response = await api.get(`/projects/${projectId}/history/${revision.id}/diff`, {
        params: filePath ? { path: filePath } : undefined,
      });
      setViewer({
        kind: 'diff',
        title: filePath ? `Changes to ${filePath}` : `Changes since ${revision.shortId}`,
        content: response.data.data.patch,
      });
    } catch (error) {
      await dialog.alert({ title: 'Comparison unavailable', message: error.response?.data?.message || 'TexOwl could not compare this version.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const restore = async (revision, filePath = null) => {
    const target = filePath ? `“${filePath}”` : 'the complete project';
    const confirmed = await dialog.confirm({
      title: filePath ? 'Restore this file?' : 'Restore this project version?',
      message: `Restore ${target} from ${relativeTime(revision.createdAt)}? TexOwl will create a safety checkpoint first, so this restoration can be undone.`,
      confirmLabel: 'Restore version',
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      // Text typed just now is written first, so the safety checkpoint holds it.
      await onBeforeRestore?.();
      const response = await api.post(`/projects/${projectId}/history/${revision.id}/restore`, filePath ? { path: filePath } : {});
      await onRestored?.(response.data.data);
      await load();
    } catch (error) {
      await dialog.alert({ title: 'Restore failed', message: error.response?.data?.message || 'The current project was not replaced.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const backupNow = async () => {
    setBusy(true);
    try {
      const response = await api.post(`/projects/${projectId}/history/backup`);
      const destination = response.data.data.driver === 'r2' ? 'Cloudflare R2' : 'a backup folder on this computer';
      await dialog.alert({ title: 'Backup saved', message: `A backup of this project's history was saved to ${destination}.` });
    } catch (error) {
      await dialog.alert({ title: 'Backup failed', message: error.response?.data?.message || 'The backup could not be saved. Try again.', tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full w-[340px] flex-shrink-0 flex-col bg-panel">
      <header className="border-b border-line px-4 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/15 text-accent"><History size={18} /></div>
          <div>
            <h2 className="text-sm font-bold text-ink">Project history</h2>
            <p className="text-[11px] text-muted">Git-backed and restorable</p>
          </div>
          <button disabled={loading || busy} onClick={load} className="ml-auto rounded-lg p-2 text-muted hover:bg-sel hover:text-ink disabled:opacity-40" title="Refresh history">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button onClick={createVersion} disabled={busy} className="flex items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-bold text-white hover:bg-accent-hi disabled:opacity-50">
            <Tag size={13} /> Name version
          </button>
          <button onClick={backupNow} disabled={busy} className="flex items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs font-semibold text-ink hover:bg-sel disabled:opacity-50">
            <CloudUpload size={13} /> Back up now
          </button>
        </div>
        <button
          onClick={() => window.dispatchEvent(new CustomEvent(GITHUB_PUSH_EVENT))}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs font-semibold text-ink hover:bg-sel"
          title="Send the project as it is now to a GitHub repository. Nothing is pushed until you ask."
        >
          <Github size={13} /> Push to GitHub
        </button>
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-well/60 px-3 py-2 text-[11px] text-muted">
          <ShieldCheck size={14} className="text-accent" />
          <span>{storeState?.objectStore?.driver === 'r2' ? 'Cloud backups use Cloudflare R2' : 'Backups are kept on this computer'}</span>
        </div>
      </header>

      <div className="flex border-b border-line px-3 pt-2">
        {['all', 'named'].map((value) => (
          <button key={value} onClick={() => setFilter(value)} className={`flex-1 border-b-2 px-2 py-2 text-[11px] font-bold uppercase tracking-wider ${filter === value ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
            {value === 'all' ? 'All history' : 'Named versions'}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> Loading history…</div>
        ) : visibleRevisions.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-muted">No named versions yet.</div>
        ) : visibleRevisions.map((revision, index) => {
          const active = selected?.id === revision.id;
          return (
            <article key={revision.id} className="relative pl-6">
              {index < visibleRevisions.length - 1 && <div className="absolute bottom-0 left-[7px] top-5 w-px bg-line" />}
              <div className={`absolute left-0 top-4 h-[15px] w-[15px] rounded-full border-2 ${revision.label ? 'border-accent bg-accent' : 'border-line bg-panel'}`} />
              <button onClick={() => setSelectedId(revision.id)} className={`mb-2 w-full rounded-xl border p-3 text-left transition ${active ? 'border-accent/60 bg-accent/10' : 'border-line bg-well/35 hover:bg-sel'}`}>
                <div className="flex items-start gap-2">
                  <GitCommitHorizontal size={14} className="mt-0.5 flex-shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-ink">{revision.label || revision.message}</p>
                    <p className="mt-1 text-[10px] text-muted">{relativeTime(revision.createdAt)} · {revision.shortId}</p>
                  </div>
                  {revision.label && <Tag size={12} className="text-accent" />}
                </div>
              </button>
              {active && (
                <div className="mb-3 overflow-hidden rounded-xl border border-line bg-panel">
                  <div className="flex gap-1 border-b border-line p-2">
                    <button onClick={() => compare(revision)} className="flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-semibold text-muted hover:bg-sel hover:text-ink"><GitCompare size={12} /> Compare</button>
                    <button onClick={() => downloadFile(`${api.defaults.baseURL}/projects/${projectId}/history/${revision.id}/download`)} className="rounded-md p-1.5 text-muted hover:bg-sel hover:text-ink" title="Download this version"><Download size={13} /></button>
                    <button disabled={revision.id === revisions[0]?.id} onClick={() => restore(revision)} className="rounded-md p-1.5 text-muted hover:bg-sel hover:text-ink disabled:opacity-30" title="Restore complete project"><RotateCcw size={13} /></button>
                  </div>
                  <div className="max-h-48 overflow-y-auto py-1">
                    {revision.changedFiles.length === 0 ? <p className="px-3 py-2 text-[11px] text-muted">Named checkpoint with no file changes.</p> : revision.changedFiles.slice(0, 75).map((file) => (
                      <div key={`${file.status}-${file.path}`} className="group flex items-center gap-2 px-3 py-1.5 hover:bg-sel">
                        <span className="w-4 text-[10px] font-bold text-accent" title={statusLabel[file.status]}>{file.status}</span>
                        <button onClick={() => openFile(revision, file.path)} className="min-w-0 flex-1 truncate text-left text-[11px] text-muted group-hover:text-ink" title={file.path}>{file.path}</button>
                        <button onClick={() => compare(revision, file.path)} className="p-1 text-muted opacity-0 hover:text-ink group-hover:opacity-100" title="Compare file"><GitCompare size={11} /></button>
                        {file.status !== 'D' && <button onClick={() => restore(revision, file.path)} className="p-1 text-muted opacity-0 hover:text-ink group-hover:opacity-100" title="Restore file"><RotateCcw size={11} /></button>}
                      </div>
                    ))}
                    {revision.changedFiles.length > 75 && (
                      <p className="border-t border-line px-3 py-2 text-[10px] text-muted">
                        {revision.changedFiles.length - 75} more changed files are included in this version.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {busy && <div className="border-t border-line px-4 py-2 text-center text-[11px] text-muted">Securing project history…</div>}
      <PatchViewer viewer={viewer} onClose={() => setViewer(null)} />
    </div>
  );
}
