import React, { useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ChevronRight, FileArchive, KeyRound, Loader2, Lock, Plus, Upload,
} from 'lucide-react';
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
            <span className="flex-1 text-sm font-semibold text-ink">Private repository?</span>
            <ChevronRight size={16} className={`text-muted transition-transform ${showPrivate ? 'rotate-90' : ''}`} />
          </button>
          {showPrivate && (
            <div className="px-5 pb-5 space-y-3 text-sm text-muted">
              <p>
                If you have signed in to GitHub with Git on this computer (for example through GitHub Desktop or Git Credential Manager), it just works. Otherwise paste an access token:
              </p>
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
    </div>
  );
}

/* -------------------------------------------------------------- result -- */

export function ImportResult({ result, onOpen }) {
  const { data: project, imported, skipped = [], otherFiles = 0, mainFile, compiler } = result;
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

      <div className="rounded-2xl border border-warn/40 bg-warn/5 p-5 flex-1">
        <p className="text-sm font-semibold text-ink mb-1">
          {skipped.length} file{skipped.length === 1 ? ' was' : 's were'} left out
        </p>
        <p className="text-xs text-muted mb-3">
          TexOwl keeps LaTeX sources, bibliographies and PDF, PNG, JPG, WebP or EPS images. If the document uses one of these files, convert it (for example .svg to .pdf) and upload it in the editor.
        </p>
        <ul className="max-h-56 overflow-y-auto space-y-1.5 text-xs">
          {skipped.map((s) => (
            <li key={s.path} className="flex gap-3">
              <span className="font-mono text-ink truncate flex-1" title={s.path}>{s.path}</span>
              <span className="text-muted flex-shrink-0">{s.reason}</span>
            </li>
          ))}
        </ul>
      </div>

      <SubmitBar onClick={onOpen}>Open project</SubmitBar>
    </div>
  );
}
