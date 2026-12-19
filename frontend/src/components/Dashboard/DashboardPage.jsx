import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, Check, CheckCircle2, Cloud, CloudOff, FolderOpen, Github, Info, Loader2, Plus,
  RefreshCw, Star, Upload, X, XCircle,
} from 'lucide-react';
import ProjectDashboard from '../Projects/ProjectDashboard.jsx';
import GithubConnectDialog from '../Github/GithubConnectDialog.jsx';
import ShareBanner from './ShareBanner.jsx';
import { fetchTexStatus } from '../Setup/texApi.js';
import { getSyncOverview, providerLabel, timeAgo } from '../Sync/syncApi.js';
import {
  GITHUB_CHANGED, announceGithubChange, disconnectGithub, getGithubStatus, isFromGithub,
} from '../../services/github.js';
import {
  APP_VERSION, REPO_URL, getTexDefaultState, isDesktop, openDefaultAppsSettings, openExternal, pickTexFile,
} from '../../services/desktop.js';
import { useDialog } from '../Common/DialogProvider.jsx';

const TEX_CACHE = 'texowl-doctor';
const UPDATE_KEY = 'texowl-update-available';
const CHECKLIST_HIDDEN = 'texowl-getting-started-hidden';
const STARRED = 'texowl-starred';

const readStore = (store, key) => { try { return store.getItem(key); } catch { return null; } };
const writeStore = (store, key, value) => { try { store.setItem(key, value); } catch { /* ignore */ } };

/** TeX status: the server check compiles a test document, so reuse it for the session. */
function useTexStatus() {
  const [tex, setTex] = useState(() => {
    try { return JSON.parse(readStore(sessionStorage, TEX_CACHE)) || null; } catch { return null; }
  });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (tex) return;
    fetchTexStatus()
      .then((r) => { setTex(r); writeStore(sessionStorage, TEX_CACHE, JSON.stringify(r)); })
      .catch(() => setFailed(true));
  }, [tex]);
  return { tex, failed };
}

const TONES = {
  good: 'bg-good/15 text-good',
  warn: 'bg-warn/15 text-warn',
  bad: 'bg-danger/15 text-danger',
  muted: 'bg-sel text-muted',
};

function StatusCard({ icon: Icon, iconNode, spin, title, tone = 'muted', status, detail, action, secondary }) {
  return (
    <div className="flex flex-col rounded-2xl border border-line bg-panel p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-muted">{title}</span>
        {iconNode || <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${TONES[tone]}`}><Icon size={16} className={spin ? 'animate-spin' : ''} /></span>}
      </div>
      <p className="break-words font-bold text-ink">{status}</p>
      <p className="mt-1 flex-1 text-xs leading-5 text-muted">{detail}</p>
      {(action || secondary) && (
        <div className="mt-4 flex items-center gap-3">
          {action && (
            <button onClick={action.onClick} className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-accent hover:underline">
              {action.label} <ArrowRight size={13} />
            </button>
          )}
          {secondary && (
            <button onClick={secondary.onClick} className="ml-auto text-xs font-semibold text-muted hover:text-ink">{secondary.label}</button>
          )}
        </div>
      )}
    </div>
  );
}

function ChecklistItem({ done, optional, label, hint, onClick }) {
  return (
    <li>
      <button
        onClick={onClick}
        disabled={done}
        className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-sel disabled:hover:bg-transparent"
      >
        <span className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border ${done ? 'border-good bg-good text-panel' : 'border-line text-transparent group-hover:border-accent'}`}>
          <Check size={13} strokeWidth={3} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-sm font-semibold ${done ? 'text-muted line-through decoration-muted/50' : 'text-ink'}`}>
            {label}{optional && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-muted no-underline">optional</span>}
          </span>
          {!done && hint && <span className="block text-xs text-muted">{hint}</span>}
        </span>
        {!done && <ArrowRight size={14} className="flex-shrink-0 text-muted group-hover:text-accent" />}
      </button>
    </li>
  );
}

/**
 * Home page: quick actions, a getting-started checklist for new users, the
 * state of TeX / cloud sync / GitHub / TexOwl itself, and recent projects.
 */
export default function DashboardPage() {
  const navigate = useNavigate();
  const dialog = useDialog();
  const { openCreate, query } = useOutletContext();
  const { tex, failed: texFailed } = useTexStatus();
  const [sync, setSync] = useState(null);
  const [github, setGithub] = useState(null);
  const [projects, setProjects] = useState(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [checklistHidden, setChecklistHidden] = useState(() => readStore(localStorage, CHECKLIST_HIDDEN) === '1');
  const [starred, setStarred] = useState(() => readStore(localStorage, STARRED) === '1');
  const updateVersion = readStore(sessionStorage, UPDATE_KEY);

  const loadGithub = useCallback((verify = false) => getGithubStatus(verify).then(setGithub).catch(() => setGithub(null)), []);

  useEffect(() => {
    getSyncOverview().then(setSync).catch(() => setSync(null));
    loadGithub(true);
    const onChange = (e) => (e.detail ? setGithub(e.detail) : loadGithub());
    window.addEventListener(GITHUB_CHANGED, onChange);
    return () => window.removeEventListener(GITHUB_CHANGED, onChange);
  }, [loadGithub]);

  // A search from the top bar shows only the matching projects.
  if (query.trim()) return <ProjectDashboard mode="recent" />;

  const disconnect = async () => {
    const ok = await dialog.confirm({
      title: 'Disconnect GitHub?',
      message: `TexOwl forgets the sign-in for @${github?.user?.login} on this computer. Projects you imported stay as they are.\n\nTo revoke TexOwl's access completely, also remove it at github.com → Settings → Applications.`,
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    await disconnectGithub().catch(() => {});
    const status = await getGithubStatus().catch(() => null);
    setGithub(status);
    announceGithubChange(status);
  };

  const openTexFile = async () => {
    const picked = await pickTexFile().catch(() => null);
    if (picked) navigate('/app/open', { state: { path: picked } });
  };

  const star = () => {
    openExternal(REPO_URL);
    writeStore(localStorage, STARRED, '1');
    setStarred(true);
  };

  // ---------------------------------------------------------------- TeX --
  let texCard;
  if (!tex && !texFailed) {
    texCard = { icon: Loader2, spin: true, tone: 'muted', status: 'Checking…', detail: 'Looking for a TeX installation and compiling a test document.' };
  } else if (!tex) {
    texCard = { icon: AlertTriangle, tone: 'warn', status: 'Not checked', detail: 'TexOwl could not check your TeX installation.' };
  } else if (tex.status === 'ready') {
    const dist = [tex.dist?.name, tex.dist?.version].filter(Boolean).join(' ');
    texCard = { icon: CheckCircle2, tone: 'good', status: `${dist || 'TeX'} is ready`, detail: 'Documents compile on this computer.' };
  } else if (tex.status === 'missing') {
    texCard = { icon: XCircle, tone: 'bad', status: 'TeX is not installed', detail: 'Documents cannot compile until it is. TexOwl can install it for you.' };
  } else {
    texCard = { icon: AlertTriangle, tone: 'warn', status: 'Needs attention', detail: tex.problems?.[0] || 'Some documents may not compile until this is fixed.' };
  }
  texCard.action = { label: !tex || tex.status === 'ready' ? 'TeX setup' : 'Fix in TeX setup', onClick: () => navigate('/app/setup') };

  // --------------------------------------------------------------- sync --
  const syncRoot = sync?.settings?.root;
  const syncedProjects = (sync?.projects || []).filter((p) => p.enabled);
  const syncErrors = syncedProjects.filter((p) => p.error).length;
  const lastSync = syncedProjects.map((p) => p.lastSyncedAt).filter(Boolean).sort().pop();
  const syncCard = !sync ? {
    icon: Cloud, tone: 'muted', status: 'Loading…', detail: '',
  } : !syncRoot ? {
    icon: CloudOff, tone: 'muted', status: 'Off',
    detail: 'Keep a readable copy of every project in Dropbox, OneDrive, Google Drive or any folder.',
    action: { label: 'Choose a sync folder', onClick: () => navigate('/app/sync') },
  } : {
    icon: syncErrors ? AlertTriangle : Cloud,
    tone: syncErrors ? 'warn' : 'good',
    status: `Syncing to ${providerLabel(sync.settings.provider)}`,
    detail: syncErrors
      ? `${syncErrors} project${syncErrors === 1 ? '' : 's'} need${syncErrors === 1 ? 's' : ''} attention.`
      : `${syncedProjects.length} project${syncedProjects.length === 1 ? '' : 's'} synced · last ${timeAgo(lastSync)}`,
    action: { label: 'Cloud sync', onClick: () => navigate('/app/sync') },
  };

  // ------------------------------------------------------------- GitHub --
  const fromGithub = (projects || []).filter(isFromGithub).length;
  const githubCard = github?.connected ? {
    iconNode: github.user?.avatarUrl
      ? <img src={github.user.avatarUrl} alt="" className="h-8 w-8 rounded-lg" referrerPolicy="no-referrer" />
      : undefined,
    icon: Github,
    tone: 'good',
    status: `@${github.user?.login}`,
    detail: `Connected. ${fromGithub} project${fromGithub === 1 ? '' : 's'} imported from GitHub. To push a project, open it and choose Project, Push to GitHub.${github.persistent ? '' : ' Sign-in lasts until TexOwl restarts.'}`,
    action: { label: 'Import', onClick: () => openCreate('github') },
    secondary: { label: 'Disconnect', onClick: disconnect },
  } : github?.configured ? {
    icon: Github, tone: 'muted', status: 'Not connected',
    detail: 'Connect your account to import private repositories with one click and to push projects to GitHub.',
    action: { label: 'Connect GitHub', onClick: () => setConnectOpen(true) },
  } : {
    icon: Github, tone: 'muted', status: 'Import from GitHub',
    detail: 'Bring a public repository into TexOwl. Private ones need an access token.',
    action: { label: 'Import a repository', onClick: () => openCreate('github') },
  };

  // ------------------------------------------------------------- TexOwl --
  const appCard = updateVersion ? {
    icon: RefreshCw, tone: 'warn', status: `TexOwl ${updateVersion === 'new' ? 'update' : updateVersion} is available`,
    detail: `You have version ${APP_VERSION}. Updating keeps all your projects.`,
    action: { label: 'Update now', onClick: () => navigate('/app/about') },
  } : {
    icon: Info, tone: 'muted', status: `TexOwl ${APP_VERSION}`,
    detail: 'Report a bug, suggest a feature or check for updates.',
    action: { label: 'About', onClick: () => navigate('/app/about') },
  };

  // Windows lets only the user make an app the default for a file type, so
  // this is a step for them. It is read again when they come back from
  // Settings.
  const [texDefault, setTexDefault] = useState('unknown');
  useEffect(() => {
    const read = () => { getTexDefaultState().then(setTexDefault); };
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);

  // ---------------------------------------------------------- checklist --
  const steps = [
    { key: 'tex', done: tex?.status === 'ready', label: 'Set up TeX', hint: 'TexOwl compiles with MiKTeX, TeX Live or MacTeX on your computer.', onClick: () => navigate('/app/setup') },
    { key: 'project', done: (projects?.length || 0) > 0, label: 'Create your first project', hint: 'Start from a template, upload a .zip or import from GitHub.', onClick: () => openCreate() },
    { key: 'sync', optional: true, done: Boolean(syncRoot), label: 'Choose a sync folder', hint: 'A copy in your cloud drive, readable from any device.', onClick: () => navigate('/app/sync') },
    ...(github?.configured ? [{ key: 'github', optional: true, done: Boolean(github?.connected), label: 'Connect GitHub', hint: 'Import private repositories.', onClick: () => setConnectOpen(true) }] : []),
    ...(texDefault === 'unknown' ? [] : [{ key: 'default', optional: true, done: texDefault === 'default', label: 'Open .tex files with TexOwl', hint: 'Choose TexOwl for .tex in Windows Default apps. Windows asks you to confirm this yourself.', onClick: () => { openDefaultAppsSettings().catch(() => navigate('/app/about')); } }]),
    { key: 'star', optional: true, done: starred, label: 'Star TexOwl on GitHub', hint: 'It helps other people find a free LaTeX editor.', onClick: star },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const ready = projects !== null && sync !== null && (tex || texFailed);
  const showChecklist = ready && !checklistHidden && doneCount < steps.length;
  const hideChecklist = () => { writeStore(localStorage, CHECKLIST_HIDDEN, '1'); setChecklistHidden(true); };

  const projectCount = projects?.length;

  return (
    <div className="space-y-6">
      {/* Greeting and quick actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-ink">Welcome to TexOwl</h1>
          <p className="mt-1 text-sm text-muted">
            {projectCount === undefined || projectCount === null
              ? 'Your LaTeX projects, compiled on your own computer.'
              : `${projectCount} project${projectCount === 1 ? '' : 's'} · compiled on your own computer`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => openCreate('blank')} className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-bold text-accent-ink hover:bg-accent-hi">
            <Plus size={16} /> New project
          </button>
          <button onClick={() => openCreate('upload')} className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel px-4 py-2.5 text-sm font-semibold text-ink hover:bg-sel">
            <Upload size={16} /> Upload
          </button>
          <button onClick={() => openCreate('github')} className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel px-4 py-2.5 text-sm font-semibold text-ink hover:bg-sel">
            <Github size={16} /> From GitHub
          </button>
          {isDesktop() && (
            <button onClick={openTexFile} title="Open a .tex file from your computer and edit it where it is" className="inline-flex items-center gap-2 rounded-xl border border-line bg-panel px-4 py-2.5 text-sm font-semibold text-ink hover:bg-sel">
              <FolderOpen size={16} /> Open file
            </button>
          )}
        </div>
      </div>

      <ShareBanner />

      {/* Getting started */}
      {showChecklist && (
        <section className="rounded-2xl border border-line bg-panel p-5">
          <div className="mb-3 flex items-center gap-3">
            <h2 className="font-bold text-ink">Get started</h2>
            <span className="text-xs font-semibold text-muted">{doneCount} of {steps.length} done</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sel">
              <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
            </div>
            <button onClick={hideChecklist} title="Hide" className="rounded-full p-1 text-muted hover:bg-sel hover:text-ink"><X size={16} /></button>
          </div>
          <ul className="grid gap-x-4 md:grid-cols-2">
            {steps.map(({ key, ...step }) => <ChecklistItem key={key} {...step} />)}
          </ul>
        </section>
      )}

      {/* Status */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Status">
        <StatusCard title="TeX" {...texCard} />
        <StatusCard title="Cloud sync" {...syncCard} />
        <StatusCard title="GitHub" {...githubCard} />
        <StatusCard title="TexOwl" {...appCard} />
      </section>

      {/* Recent projects */}
      <ProjectDashboard mode="recent" onLoaded={setProjects} />

      {/* Star nudge, once the checklist is gone */}
      {!showChecklist && !starred && (
        <button
          onClick={star}
          className="flex w-full items-center gap-3 rounded-2xl border border-accent/30 bg-accent/5 px-5 py-3 text-left text-sm hover:bg-accent/10"
        >
          <Star size={16} className="flex-shrink-0 text-accent" fill="currentColor" />
          <span className="flex-1 text-muted"><b className="text-ink">Enjoying TexOwl?</b> A star on GitHub helps other students and researchers find it.</span>
          <span className="font-semibold text-accent">Star on GitHub</span>
        </button>
      )}

      <GithubConnectDialog open={connectOpen} onClose={() => setConnectOpen(false)} onConnected={setGithub} />
    </div>
  );
}
