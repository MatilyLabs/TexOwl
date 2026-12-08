import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ExternalLink, Github, Info, Loader2, Lock, Unlink, Upload, X,
} from 'lucide-react';
import {
  createGithubRepo, getGithubPublishState, linkGithubRepo, listGithubRepos, previewGithubPush,
  pushToGithub, repositoryNameFor, unlinkGithubRepo,
} from '../../services/github.js';
import { openExternal } from '../../services/desktop.js';
import { useEscapeToClose } from '../Common/useEscapeToClose.js';
import GithubConnectDialog from './GithubConnectDialog.jsx';

const errorMessage = (err, fallback) => err?.response?.data?.message || fallback;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function when(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// Notes sit on the window's own quiet surface: the icon carries the tone,
// not a coloured box. note: for information; ask: a decision is wanted;
// danger: something failed.
const NOTICE_TONES = {
  note: { Icon: Info, icon: 'text-muted', box: 'border-line text-muted' },
  ask: { Icon: AlertCircle, icon: 'text-accent', box: 'border-line text-muted' },
  danger: { Icon: AlertCircle, icon: 'text-danger', box: 'border-danger/40 text-ink' },
};

const Notice = ({ tone = 'note', children }) => {
  const { Icon, icon, box } = NOTICE_TONES[tone] || NOTICE_TONES.note;
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border bg-well/60 px-4 py-3 text-[13px] leading-5 [&_b]:font-semibold [&_b]:text-ink ${box}`}>
      <Icon size={15} className={`mt-0.5 flex-shrink-0 ${icon}`} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};

const FileList = ({ items }) => (
  <ul className="mt-2 max-h-28 space-y-0.5 overflow-auto border-t border-line pt-2 font-mono text-xs">
    {items.map((item) => (
      <li key={item.path} className="flex justify-between gap-3">
        <span className="truncate text-ink" title={item.path}>{item.path}</span>
        <span className="flex-shrink-0 text-muted">{item.reason === 'repository' ? 'another repository' : formatBytes(item.bytes)}</span>
      </li>
    ))}
  </ul>
);

/** Choose where the project goes: a new repository, or one that exists. */
function ChooseRepository({ projectId, projectName, onLinked }) {
  const [mode, setMode] = useState('new');
  const [name, setName] = useState(() => repositoryNameFor(projectName));
  const [isPrivate, setIsPrivate] = useState(true);
  const [repos, setRepos] = useState(null);
  const [existing, setExisting] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    listGithubRepos().then(setRepos).catch(() => setRepos([]));
  }, []);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const link = mode === 'new'
        ? await createGithubRepo(projectId, { name: name.trim(), private: isPrivate })
        : await linkGithubRepo(projectId, existing.trim());
      onLinked(link);
    } catch (err) {
      setError(errorMessage(err, 'TexOwl could not connect the project to this repository.'));
    } finally {
      setBusy(false);
    }
  };

  const ready = mode === 'new' ? name.trim() : existing.trim();
  const tab = (value, label) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === value}
      onClick={() => { setMode(value); setError(null); }}
      className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${mode === value ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Choose the GitHub repository this project is pushed to. You choose once; it can be changed later.</p>
      <div role="tablist" aria-label="Repository" className="flex gap-1 rounded-xl bg-well p-1">
        {tab('new', 'New repository')}
        {tab('existing', 'Existing repository')}
      </div>

      {mode === 'new' ? (
        <div className="space-y-3">
          <div>
            <label htmlFor="gh-push-name" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted">Repository name</label>
            <input
              id="gh-push-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              spellCheck={false}
              className="w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>
          <label className="flex items-start gap-2.5 text-sm text-ink">
            <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent))]" />
            <span>
              Private
              <span className="block text-xs text-muted">
                {isPrivate ? 'Only you, and people you invite on GitHub, can see it.' : 'Public: anyone on the internet can see everything you push.'}
              </span>
            </span>
          </label>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label htmlFor="gh-push-existing" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted">Repository</label>
            <input
              id="gh-push-existing"
              value={existing}
              onChange={(e) => setExisting(e.target.value)}
              placeholder="owner/name"
              list="gh-push-repos"
              spellCheck={false}
              className="w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
            <datalist id="gh-push-repos">
              {(repos || []).map((repo) => <option key={repo.fullName} value={repo.fullName} />)}
            </datalist>
          </div>
          <p className="text-xs text-muted">
            If the repository already has files, TexOwl asks before it puts this project on top of them.
          </p>
        </div>
      )}

      {error && <Notice tone="danger">{error}</Notice>}

      <button
        onClick={connect}
        disabled={busy || !ready}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-bold text-accent-ink hover:bg-accent-hi disabled:opacity-50"
      >
        {busy && <Loader2 size={16} className="animate-spin" />}
        {mode === 'new' ? 'Create repository' : 'Use this repository'}
      </button>
    </div>
  );
}

/**
 * Push the project to GitHub. Every change is already a version in the local
 * history; this sends the project as it is now, and only when asked.
 * `beforePush` writes text typed just now to disk first.
 */
export default function GithubPushDialog({ projectId, projectName, onClose, beforePush }) {
  const [state, setState] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [message, setMessage] = useState('');
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState(null);
  const [remoteChanged, setRemoteChanged] = useState(null); // the server's sentence
  const [result, setResult] = useState(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const modalRef = useRef(null);
  const beforePushRef = useRef(beforePush);
  beforePushRef.current = beforePush;
  useEscapeToClose(modalRef, onClose, !pushing);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      try { await beforePushRef.current?.(); } catch { /* what is on disk is compared */ }
      const next = await getGithubPublishState(projectId);
      setState(next);
      setPreview(null);
      if (next.link && !next.ownRepository && !next.historyError) {
        setPreview(await previewGithubPush(projectId));
      }
    } catch (err) {
      setLoadError(errorMessage(err, 'TexOwl could not read the GitHub connection of this project.'));
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  const push = async (replaceRemote = false) => {
    setPushing(true);
    setError(null);
    setRemoteChanged(null);
    try {
      try { await beforePushRef.current?.(); } catch { /* what is on disk is pushed */ }
      const done = await pushToGithub(projectId, { message, replaceRemote });
      setResult(done);
      setMessage('');
      setState((current) => ({ ...current, link: done.link, changed: false }));
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === 'GITHUB_REMOTE_CHANGED') {
        setRemoteChanged(errorMessage(err, 'The repository on GitHub has changes that were not pushed from TexOwl.'));
      } else if (code === 'GITHUB_SIGNED_OUT') {
        setError(errorMessage(err, 'Your GitHub sign-in is no longer accepted. Sign in again.'));
        await load();
      } else {
        setError(errorMessage(err, 'The push to GitHub did not go through.'));
      }
    } finally {
      setPushing(false);
    }
  };

  const disconnect = async () => {
    setError(null);
    try {
      await unlinkGithubRepo(projectId);
      setResult(null);
      setRemoteChanged(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, 'TexOwl could not disconnect the repository.'));
    }
  };

  const link = state?.link;
  const limit = state?.limits ? formatBytes(state.limits.refusedBytes) : '100 MB';
  const skipped = (result || preview)?.skipped || [];
  const large = (result || preview)?.large || [];
  const tooLarge = useMemo(() => skipped.filter((item) => item.reason === 'too-large'), [skipped]);
  const nested = useMemo(() => skipped.filter((item) => item.reason === 'repository'), [skipped]);

  let body;
  if (loadError) {
    body = (
      <div className="space-y-4">
        <Notice tone="danger">{loadError}</Notice>
        <button onClick={load} className="w-full rounded-xl border border-line px-5 py-2.5 text-sm font-bold text-ink hover:bg-sel">Try again</button>
      </div>
    );
  } else if (!state) {
    body = <p className="flex items-center gap-2 py-8 text-sm text-muted"><Loader2 size={16} className="animate-spin text-accent" /> Checking the project…</p>;
  } else if (!state.configured) {
    body = <Notice>GitHub sign-in is not set up in this copy of TexOwl, so projects cannot be pushed from here.</Notice>;
  } else if (state.ownRepository) {
    body = <Notice>{state.ownRepositoryMessage}</Notice>;
  } else if (!state.connected) {
    body = (
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Sign in to GitHub to push this project to a repository of yours. TexOwl pushes only when you press Push;
          every change stays in the project history on this computer either way.
        </p>
        {error && <Notice tone="danger">{error}</Notice>}
        <button
          onClick={() => setConnectOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-bold text-accent-ink hover:bg-accent-hi"
        >
          <Github size={16} /> Sign in with GitHub
        </button>
      </div>
    );
  } else if (state.historyError) {
    body = <Notice>{state.historyError}</Notice>;
  } else if (!link) {
    body = <ChooseRepository projectId={projectId} projectName={projectName} onLinked={load} />;
  } else {
    body = (
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-well/60 px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => openExternal(link.url)}
              className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-ink hover:text-accent"
              title="Open the repository on GitHub"
            >
              <span className="truncate">{link.repo}</span>
              <ExternalLink size={13} className="flex-shrink-0 opacity-70" />
            </button>
            <span className="ml-auto flex flex-shrink-0 items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted">
              {link.private && <Lock size={10} />}{link.private ? 'Private' : 'Public'}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
            Branch {link.branch} · {link.pushedAt ? `last pushed ${when(link.pushedAt)}` : 'not pushed yet'}
          </p>
        </div>

        {result ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-line bg-well/60 px-4 py-3 text-[13px] leading-5 text-ink" role="status">
            <CheckCircle2 size={15} className="mt-0.5 flex-shrink-0 text-good" />
            <div className="min-w-0 flex-1">
              {result.pushed
                ? `Pushed ${result.files} ${result.files === 1 ? 'file' : 'files'} (${formatBytes(result.bytes)}).`
                : 'GitHub already has this version of the project. Nothing was pushed.'}
              {result.pushed && (
                <button onClick={() => openExternal(result.commitUrl)} className="ml-1 font-semibold text-accent hover:underline">
                  View on GitHub
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink" role="status">
            {state.changed === false
              ? 'Everything in this project is on GitHub.'
              : link.pushedAt ? 'The project has changes that are not on GitHub yet.' : 'This project has not been pushed yet.'}
            {preview && <span className="text-muted"> {preview.files} {preview.files === 1 ? 'file' : 'files'}, {formatBytes(preview.bytes)}.</span>}
          </p>
        )}

        {tooLarge.length > 0 && (
          <Notice>
            <b>{tooLarge.length === 1 ? 'One file stays' : `${tooLarge.length} files stay`} on this computer.</b>{' '}
            GitHub does not accept files larger than {limit}, so {tooLarge.length === 1 ? 'it is' : 'they are'} left out of the push.
            {tooLarge.length === 1 ? ' It remains' : ' They remain'} in the project and its history here.
            <FileList items={tooLarge} />
          </Notice>
        )}
        {nested.length > 0 && (
          <Notice>
            <b>Left out:</b> {nested.length === 1 ? 'a folder that is' : 'folders that are'} recorded as another Git repository.
            <FileList items={nested} />
          </Notice>
        )}
        {large.length > 0 && !result && (
          <Notice>
            <b>Large {large.length === 1 ? 'file' : 'files'}.</b> GitHub accepts {large.length === 1 ? 'it' : 'them'} but recommends keeping files under{' '}
            {state.limits ? formatBytes(state.limits.warnedBytes) : '50 MB'}; the push may take a while.
            <FileList items={large} />
          </Notice>
        )}
        {!link.private && !result && (
          <p className="text-xs text-muted">This repository is public: anyone on the internet can see what you push.</p>
        )}

        {remoteChanged && (
          <Notice tone="ask">
            <b>{remoteChanged}</b>
            <p className="mt-1">
              Pushing puts this project on top of them: the branch will then hold the project as it is in TexOwl.
              The commits already on GitHub stay in the repository&apos;s history and can be brought back there.
            </p>
            <div className="mt-3 flex gap-2">
              <button onClick={() => push(true)} disabled={pushing} className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-bold text-accent-ink hover:bg-accent-hi disabled:opacity-50">
                Push my project on top
              </button>
              <button onClick={() => setRemoteChanged(null)} disabled={pushing} className="rounded-lg border border-line px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-sel">
                Do not push
              </button>
            </div>
          </Notice>
        )}
        {error && <Notice tone="danger">{error}</Notice>}

        {!remoteChanged && (
          <div className="space-y-3">
            <div>
              <label htmlFor="gh-push-message" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted">Describe this push (optional)</label>
              <input
                id="gh-push-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !pushing) push(); }}
                maxLength={200}
                placeholder="Update from TexOwl"
                className="w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>
            <button
              onClick={() => push()}
              disabled={pushing}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-bold text-accent-ink hover:bg-accent-hi disabled:opacity-60"
            >
              {pushing ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              {pushing ? 'Pushing to GitHub…' : 'Push to GitHub'}
            </button>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line pt-3 text-xs text-muted">
          <span>Signed in as @{state.user?.login}</span>
          <button onClick={disconnect} disabled={pushing} className="flex items-center gap-1.5 font-semibold hover:text-ink disabled:opacity-50" title="The repository on GitHub is not changed">
            <Unlink size={12} /> Use another repository
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-well/70 backdrop-blur-md" onClick={pushing ? undefined : onClose} />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gh-push-title"
        className="relative max-h-[90vh] w-full max-w-md overflow-auto rounded-2xl border border-line bg-panel p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-start gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-ink text-panel"><Github size={20} /></span>
          <div className="min-w-0">
            <h2 id="gh-push-title" className="text-lg font-bold text-ink">Push to GitHub</h2>
            <p className="text-xs text-muted">Sends the project as it is now. Nothing is pushed until you press Push.</p>
          </div>
          <button onClick={onClose} disabled={pushing} className="ml-auto rounded-full p-1.5 text-muted hover:bg-sel hover:text-ink disabled:opacity-40" title="Close">
            <X size={18} />
          </button>
        </div>
        {body}
      </div>
      <GithubConnectDialog open={connectOpen} onClose={() => setConnectOpen(false)} onConnected={load} />
    </div>
  );
}
