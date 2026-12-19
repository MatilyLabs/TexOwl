import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ChevronRight, FileArchive, Github, Info, KeyRound, Loader2, Lock, Plus, Search, Upload,
} from 'lucide-react';
import { describeSkipped } from './importNotes.js';
import { GITHUB_CHANGED, getGithubStatus, listGithubRepos } from '../../services/github.js';
import GithubConnectDialog from '../Github/GithubConnectDialog.jsx';
import api from '../../services/api.js';
import { COMPILERS } from '../../../../shared/constants.js';
import LocationPicker from './LocationPicker.jsx';

const errorMessage = (err, fallback) => err?.response?.data?.message || (err?.code === 'ERR_NETWORK' ? 'TexOwl could not reach its backend.' : fallback);

const sizeLabel = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const label = 'block text-sm font-bold text-ink mb-2 uppercase tracking-wider pl-1';
const input = 'w-full bg-panel border border-line rounded-2xl px-5 py-4 text-ink placeholder-muted font-medium outline-none focus:ring-4 focus:ring-accent/10 focus:border-accent transition-all';

function BackButton({ onClick, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex items-center gap-2 text-accent font-bold text-sm mb-8 hover:underline disabled:opacity-40">
      <Plus size={16} className="rotate-45" /> Back to options
    </button>
  );
}

function NameAndCompiler({ name, setName, placeholder, compiler, setCompiler }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4">
      <div>
        <label className={label}>Project name <span className="normal-case font-medium text-muted tracking-normal">(optional)</span></label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} className={input} />
      </div>
      <div>
        <label className="block font-bold text-ink mb-2 uppercase tracking-wider pl-1 text-[10px] sm:mt-1.5">Compiler</label>
        <select
          value={compiler}
          onChange={(e) => setCompiler(e.target.value)}
          className="w-full bg-panel border border-line rounded-xl px-4 py-2 text-sm font-bold text-ink outline-none focus:border-accent"
        >
          <option value="auto">Detect automatically</option>
          {COMPILERS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
    </div>
  );
}

function SubmitBar({ onClick, disabled, busy, busyLabel, children }) {
  return (
    <div className="mt-8 pt-6 border-t border-line flex justify-end">
      <button
        onClick={onClick}
        disabled={disabled || busy}
        className="bg-accent text-accent-ink px-10 py-4 rounded-2xl font-black uppercase tracking-widest text-sm hover:bg-accent-hi active:scale-95 transition-all shadow-xl shadow-accent/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-3"
      >
        {busy ? <Loader2 size={20} className="animate-spin" /> : <ChevronRight size={20} />}
        {busy ? busyLabel : children}
      </button>
    </div>
  );
}

const ErrorNote = ({ message }) => message && (
  <p className="mt-4 flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
    <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" /> <span>{message}</span>
  </p>
);

/* ------------------------------------------------------------- upload -- */

export function UploadImportStep({ onBack, onImported }) {
  const [file, setFile] = useState(null);
  const [name, setName] = useState('');
  const [compiler, setCompiler] = useState('auto');
  const [location, setLocation] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  const busy = progress !== null;

  const choose = (picked) => {
    if (!picked) return;
    if (!/\.(zip|tex)$/i.test(picked.name)) {
      setError('Choose a .zip file, or a single .tex file.');
      return;
    }
    setError(null);
    setFile(picked);
  };

  const submit = async () => {
    if (!file) return;
    const form = new FormData();
    if (name.trim()) form.append('name', name.trim());
    form.append('compiler', compiler);
    if (location) form.append('location', location);
    form.append('file', file);
    setError(null);
    setProgress(0);
    try {
      const res = await api.post('/projects/import/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (e) => e.total && setProgress(Math.round((e.loaded / e.total) * 100)),
      });
      onImported(res.data);
    } catch (err) {
      setError(errorMessage(err, 'The project could not be imported.'));
      setProgress(null);
    }
  };

  return (
    <div className="flex flex-col flex-1">
      <BackButton onClick={onBack} disabled={busy} />
      <div className="mb-8">
        <h3 className="text-2xl font-bold text-ink mb-2">Upload a project</h3>
        <p className="text-muted text-sm">
          A .zip downloaded from Overleaf (Menu → Download → Source), from GitHub, or any zipped folder. TexOwl finds the main file and compiler for you.
        </p>
      </div>

      <div className="space-y-6 flex-1">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files?.[0]); }}
          disabled={busy}
          className={`w-full flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${dragging ? 'border-accent bg-accent/10' : 'border-line hover:border-accent/60 hover:bg-sel/40'}`}
        >
          {file ? (
            <>
              <FileArchive size={32} className="text-accent" />
              <span className="font-semibold text-ink break-all">{file.name}</span>
              <span className="text-xs text-muted">{sizeLabel(file.size)} · click to choose another file</span>
            </>
          ) : (
            <>
              <Upload size={32} className="text-muted" />
              <span className="font-semibold text-ink">Drop a .zip here, or click to choose</span>
              <span className="text-xs text-muted">.zip or .tex</span>
            </>
          )}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".zip,.tex,application/zip"
          className="hidden"
          onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }}
        />

        <NameAndCompiler
          name={name}
          setName={setName}
          placeholder={file ? file.name.replace(/\.(zip|tex)$/i, '').replace(/[-_]+/g, ' ') : 'Taken from the file name'}
          compiler={compiler}
          setCompiler={setCompiler}
        />

        <LocationPicker value={location} onChange={setLocation} projectName={name.trim() || (file ? file.name.replace(/.(zip|tex)$/i, '').replace(/[-_]+/g, ' ') : 'Imported project')} />

        {busy && (
          <div>
            <div className="h-1.5 rounded-full bg-sel overflow-hidden">
              <div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} />
            </div>
            <p className="mt-2 text-xs text-muted">{progress < 100 ? `Uploading… ${progress}%` : 'Checking files and saving the first version…'}</p>
          </div>
        )}
        <ErrorNote message={error} />
      </div>

      <SubmitBar onClick={submit} disabled={!file} busy={busy} busyLabel="Importing…">Import project</SubmitBar>
    </div>
  );
}

/* ------------------------------------------------------------- GitHub -- */

export function GithubImportStep({ onBack, onImported }) {
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [token, setToken] = useState('');
  const [showPrivate, setShowPrivate] = useState(false);
  const [name, setName] = useState('');
  const [compiler, setCompiler] = useState('auto');
  const [location, setLocation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [account, setAccount] = useState(null); // GitHub connection status
  const [connectOpen, setConnectOpen] = useState(false);
  const [repos, setRepos] = useState(null);
  const [repoFilter, setRepoFilter] = useState('');

  useEffect(() => {
    const refresh = () => getGithubStatus().then(setAccount).catch(() => setAccount(null));
    refresh();
    window.addEventListener(GITHUB_CHANGED, refresh);
    return () => window.removeEventListener(GITHUB_CHANGED, refresh);
  }, []);

  useEffect(() => {
    if (!account?.connected) { setRepos(null); return; }
    listGithubRepos().then(setRepos).catch(() => setRepos([]));
  }, [account?.connected, account?.user?.login]);

  const shownRepos = useMemo(() => {
    const q = repoFilter.trim().toLowerCase();
    return (repos || []).filter((r) => !q || r.fullName.toLowerCase().includes(q)).slice(0, 8);
  }, [repos, repoFilter]);

  const repoGuess = url.trim().replace(/\.git$/i, '').split(/[/:]/).filter(Boolean).pop() || '';

  const submit = async () => {
    if (!url.trim()) return;
    setBusy(true); setError(null);
    try {
      const res = await api.post('/projects/import/github', {
        url: url.trim(),
        branch: branch.trim() || undefined,
        token: token.trim() || undefined,
        name: name.trim() || undefined,
        compiler,
        location: location || undefined,
      }, { timeout: 240000 });
      setToken('');
      onImported(res.data);
    } catch (err) {
      setError(errorMessage(err, 'The repository could not be imported.'));
      if (err?.response?.status === 404) setShowPrivate(true);
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col flex-1">
      <BackButton onClick={onBack} disabled={busy} />
      <div className="mb-8">
        <h3 className="text-2xl font-bold text-ink mb-2">Import from GitHub</h3>
        <p className="text-muted text-sm">TexOwl downloads the latest version of the repository into a new project. Your GitHub repository is not changed.</p>
      </div>

      <div className="space-y-6 flex-1">
        {account?.connected && repos && repos.length > 0 && (
          <div>
            <label className={label}>Your repositories <span className="normal-case font-medium text-muted tracking-normal">(@{account.user?.login})</span></label>
            <div className="rounded-2xl border border-line bg-panel">
              <div className="relative border-b border-line">
                <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={repoFilter}
                  onChange={(e) => setRepoFilter(e.target.value)}
                  placeholder="Filter repositories"
                  className="w-full bg-transparent py-3 pl-10 pr-4 text-sm text-ink outline-none placeholder-muted"
                />
              </div>
              <ul className="max-h-56 overflow-y-auto py-1">
                {shownRepos.map((r) => (
                  <li key={r.fullName}>
                    <button
                      type="button"
                      onClick={() => { setUrl(r.url); setBranch(''); }}
                      className={`flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-sel ${url === r.url ? 'bg-sel' : ''}`}
                    >
                      {r.private ? <Lock size={13} className="flex-shrink-0 text-warn" /> : <Github size={13} className="flex-shrink-0 text-muted" />}
                      <span className="min-w-0 flex-1 truncate font-mono text-ink">{r.fullName}</span>
                      {url === r.url && <CheckCircle2 size={14} className="flex-shrink-0 text-accent" />}
                    </button>
                  </li>
                ))}
                {shownRepos.length === 0 && <li className="px-4 py-3 text-xs text-muted">No repository matches.</li>}
              </ul>
            </div>
          </div>
        )}

        <div>
          <label className={label}>Repository</label>
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
            placeholder="https://github.com/owner/repository"
            spellCheck={false}
            className={`${input} font-mono text-sm`}
          />
          <p className="mt-2 pl-1 text-xs text-muted">A link to a folder (…/tree/main/paper) imports just that folder.</p>
        </div>

        <div>
          <label className={label}>Branch <span className="normal-case font-medium text-muted tracking-normal">(optional, default branch if empty)</span></label>
          <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" spellCheck={false} className={`${input} font-mono text-sm`} />
        </div>

        <div className="rounded-2xl border border-line bg-panel">
          <button
            type="button"
            onClick={() => setShowPrivate((v) => !v)}
            className="w-full flex items-center gap-3 px-5 py-4 text-left"
          >
            <Lock size={16} className="text-muted" />
            <span className="flex-1 text-sm font-semibold text-ink">
              {account?.connected ? `Private repositories: connected as @${account.user?.login}` : 'Private repository?'}
            </span>
            <ChevronRight size={16} className={`text-muted transition-transform ${showPrivate ? 'rotate-90' : ''}`} />
          </button>
          {showPrivate && (
            <div className="px-5 pb-5 space-y-3 text-sm text-muted">
              {account?.connected ? (
                <p>TexOwl uses your GitHub account for this download. To use a different account for this one repository, paste an access token:</p>
              ) : account?.configured ? (
                <>
                  <button
                    type="button"
                    onClick={() => setConnectOpen(true)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-panel hover:opacity-90"
                  >
                    <Github size={16} /> Connect GitHub
                  </button>
                  <p>Or paste an access token for this download only:</p>
                </>
              ) : (
                <p>Paste an access token:</p>
              )}
              <div className="relative">
                <KeyRound size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="github_pat_…"
                  className="w-full bg-well border border-line rounded-xl pl-11 pr-4 py-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <p className="text-xs">
                Create a fine-grained token at{' '}
                <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className="text-accent hover:underline">github.com/settings/personal-access-tokens</a>
                {' '}with read-only <b>Contents</b> access to this repository. TexOwl uses it for this download only and does not save it.
              </p>
            </div>
          )}
        </div>

        <NameAndCompiler name={name} setName={setName} placeholder={repoGuess || 'Taken from the repository name'} compiler={compiler} setCompiler={setCompiler} />

        <LocationPicker value={location} onChange={setLocation} projectName={name.trim() || repoGuess || 'Imported project'} />

        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 size={14} className="animate-spin text-accent" /> Downloading from GitHub. Large repositories can take a minute…
          </p>
        )}
        <ErrorNote message={error} />
      </div>

      <SubmitBar onClick={submit} disabled={!url.trim()} busy={busy} busyLabel="Importing…">Import repository</SubmitBar>
      <GithubConnectDialog open={connectOpen} onClose={() => setConnectOpen(false)} onConnected={setAccount} />
    </div>
  );
}

/* -------------------------------------------------------------- result -- */

export function ImportResult({ result, onOpen }) {
  const { data: project, imported, skipped = [], otherFiles = 0, mainFile, compiler } = result;
  const notes = describeSkipped(skipped);
  return (
    <div className="flex flex-col flex-1">
      <div className="mb-6 flex items-start gap-4">
        <CheckCircle2 size={32} className="text-good flex-shrink-0" />
        <div>
          <h3 className="text-2xl font-bold text-ink mb-1">{project.name} is ready</h3>
          <p className="text-muted text-sm">
            {imported} file{imported === 1 ? '' : 's'} imported. Main file <span className="font-mono text-ink">{mainFile}</span>, compiled with {compiler}.
            {otherFiles > 0 && ` ${otherFiles} other file${otherFiles === 1 ? ' was' : 's were'} not needed (scripts, licences, settings).`}
          </p>
        </div>
      </div>

      {/* Same quiet style as the notes in the GitHub push window. */}
      <div className="flex flex-1 items-start gap-2.5 rounded-xl border border-line bg-well/60 px-4 py-3 text-[13px] leading-5 text-muted [&_b]:font-semibold [&_b]:text-ink" role="status">
        <Info size={15} className="mt-0.5 flex-shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <b>{notes.title}</b>
          {notes.notes.map((note) => <p key={note} className="mt-1">{note}</p>)}
          <ul className="mt-2 max-h-56 space-y-0.5 overflow-auto border-t border-line pt-2 text-xs">
            {notes.items.map((item) => (
              <li key={item.path} className="flex justify-between gap-3">
                <span className="truncate font-mono text-ink" title={item.path}>{item.path}</span>
                <span className="flex-shrink-0 text-muted">{item.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <SubmitBar onClick={onOpen}>Open project</SubmitBar>
    </div>
  );
}
