import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Bug, CheckCircle2, Download, ExternalLink, FileText, Github, Heart, Lightbulb, Loader2,
  RefreshCw, Scale, Settings, Star,
} from 'lucide-react';
import TexOwlLogo from '../Brand/TexOwlLogo.jsx';
import {
  APP_VERSION, BUG_URL, FEATURE_URL, RELEASES_URL, REPO_URL,
  checkForUpdate, getAppInfo, installUpdate, isDesktop, openDefaultAppsSettings, openExternal,
} from '../../services/desktop.js';

const PLATFORM = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };

function LinkCard({ icon: Icon, title, text, href, tint = 'text-accent' }) {
  return (
    <button
      onClick={() => openExternal(href)}
      className="group flex items-start gap-3 rounded-2xl border border-line bg-panel p-5 text-left transition-colors hover:border-accent"
    >
      <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-sel ${tint}`}><Icon size={20} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
          {title} <ExternalLink size={12} className="text-muted opacity-0 transition-opacity group-hover:opacity-100" />
        </span>
        <span className="mt-1 block text-xs leading-5 text-muted">{text}</span>
      </span>
    </button>
  );
}

/** How to make TexOwl the app that opens .tex files, for this system. */
function FileAssociationCard({ platform }) {
  const [failed, setFailed] = useState(false);
  const steps = {
    windows: [
      'TexOwl is already in the "Open with" menu of every .tex file.',
      'To open .tex files with TexOwl on double-click, choose TexOwl for .tex in Default apps.',
    ],
    macos: [
      'In Finder, select any .tex file and choose File → Get Info.',
      'Under "Open with", choose TexOwl, then click "Change All…".',
    ],
    linux: [
      'Right-click any .tex file and choose Open With → TexOwl.',
      'Tick "Always use for this file type", or set it in the file manager under Properties → Open With.',
    ],
  }[platform] || [];

  return (
    <section className="rounded-2xl border border-line bg-panel p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-sel text-accent"><FileText size={20} /></span>
          <div>
            <h2 className="font-bold text-ink">Open .tex files with TexOwl</h2>
            <p className="mt-1 text-sm text-muted">Double-click a .tex file, or right-click it and choose Open with → TexOwl. Its folder opens as a project, edited where it is.</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
              {steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
            {failed && <p className="mt-2 text-xs text-warn">Settings did not open. Open Settings → Apps → Default apps and search for TexOwl.</p>}
          </div>
        </div>
        {platform === 'windows' && (
          <button
            onClick={() => openDefaultAppsSettings().catch(() => setFailed(true))}
            className="inline-flex flex-shrink-0 items-center gap-2 self-start rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink hover:bg-sel"
          >
            <Settings size={14} /> Open Default apps
          </button>
        )}
      </div>
    </section>
  );
}

/** Version, updates, feedback links and the licence notice (Help → About TexOwl). */
export default function AboutPage() {
  const desktop = isDesktop();
  const [info, setInfo] = useState(null);
  const [update, setUpdate] = useState({ state: 'idle' }); // idle | checking | current | available | installing | error
  const [stars, setStars] = useState(null);

  const check = useCallback(async () => {
    setUpdate({ state: 'checking' });
    try {
      const result = await checkForUpdate();
      setUpdate(result.available ? { state: 'available', ...result } : { state: 'current', ...result });
    } catch (error) {
      setUpdate({ state: 'error', message: error?.message || String(error) });
    }
  }, []);

  useEffect(() => {
    getAppInfo().then(setInfo);
    check();
    fetch('https://api.github.com/repos/MatilyLabs/TexOwl', { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((repo) => repo && setStars(repo.stargazers_count))
      .catch(() => {});
  }, [check]);

  const install = async () => {
    setUpdate((u) => ({ ...u, state: 'installing' }));
    try {
      await installUpdate(); // restarts TexOwl when done
    } catch (error) {
      setUpdate((u) => ({ ...u, state: 'error', message: error?.message || String(error) }));
    }
  };

  const version = info?.version || APP_VERSION;
  const platform = info ? `${PLATFORM[info.platform] || info.platform} · ${info.arch}` : 'Browser';

  return (
    <div className="space-y-6">
      {/* Version and updates */}
      <section className="rounded-2xl border border-line bg-panel p-6">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <TexOwlLogo className="h-12 w-auto text-ink" />
            <p className="mt-3 text-sm text-muted">A free, offline LaTeX editor that compiles on your own computer.</p>
            <p className="mt-2 font-mono text-xs text-muted">Version {version} · {platform}</p>
          </div>
          <button
            onClick={check}
            disabled={update.state === 'checking' || update.state === 'installing'}
            className="inline-flex flex-shrink-0 items-center gap-2 self-start rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink hover:bg-sel disabled:opacity-50 sm:self-center"
          >
            <RefreshCw size={14} className={update.state === 'checking' ? 'animate-spin' : ''} /> Check for updates
          </button>
        </div>

        <div className="mt-5 rounded-xl border border-line bg-well/60 px-4 py-3 text-sm">
          {update.state === 'checking' && (
            <span className="flex items-center gap-2 text-muted"><Loader2 size={16} className="animate-spin" /> Checking for a newer version…</span>
          )}
          {update.state === 'current' && (
            <span className="flex items-center gap-2 text-good"><CheckCircle2 size={16} /> TexOwl is up to date.</span>
          )}
          {update.state === 'error' && (
            <span className="flex flex-wrap items-center gap-2 text-muted">
              <AlertTriangle size={16} className="text-warn" /> Could not check for updates. Are you online?
              <button onClick={() => openExternal(RELEASES_URL)} className="font-semibold text-accent hover:underline">See the latest release</button>
            </span>
          )}
          {(update.state === 'available' || update.state === 'installing') && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-semibold text-ink">TexOwl {update.version} is available</p>
                <p className="text-xs text-muted">
                  {update.canInstall
                    ? 'It installs in a moment and TexOwl restarts. Your projects are kept.'
                    : 'Download the new version and install it over this one. Your projects are kept.'}
                </p>
              </div>
              {update.canInstall ? (
                <button
                  onClick={install}
                  disabled={update.state === 'installing'}
                  className="inline-flex flex-shrink-0 items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hi disabled:opacity-60"
                >
                  {update.state === 'installing' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                  {update.state === 'installing' ? 'Installing…' : 'Update and restart'}
                </button>
              ) : (
                <button
                  onClick={() => openExternal(update.url || RELEASES_URL)}
                  className="inline-flex flex-shrink-0 items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink hover:bg-accent-hi"
                >
                  <Download size={14} /> Download
                </button>
              )}
            </div>
          )}
          {update.state === 'idle' && <span className="text-muted">&nbsp;</span>}
        </div>
        {!desktop && (
          <p className="mt-3 text-xs text-muted">Running TexOwl from source: update with <span className="font-mono">git pull</span> and <span className="font-mono">npm run setup</span>.</p>
        )}
      </section>

      {/* Star the project */}
      <section className="relative overflow-hidden rounded-2xl border border-accent/40 bg-accent/10 p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink"><Star size={22} fill="currentColor" /></span>
            <div>
              <h2 className="text-lg font-bold text-ink">Enjoying TexOwl? Give it a star on GitHub</h2>
              <p className="mt-1 max-w-xl text-sm text-muted">
                TexOwl is free and made by a small team. A star takes one click and helps other students and
                researchers find a free, offline alternative to Overleaf.
              </p>
            </div>
          </div>
          <button
            onClick={() => openExternal(REPO_URL)}
            className="inline-flex flex-shrink-0 items-center gap-2 self-start rounded-lg bg-accent px-5 py-2.5 text-sm font-bold text-accent-ink shadow-lg shadow-accent/20 hover:bg-accent-hi sm:self-center"
          >
            <Github size={16} /> Star on GitHub{stars !== null ? ` · ${stars.toLocaleString()}` : ''}
          </button>
        </div>
      </section>

      {/* Feedback */}
      <section>
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-muted">Help make TexOwl better</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <LinkCard icon={Bug} tint="text-warn" title="Report a bug" href={BUG_URL}
            text="Something broke or looks wrong? Tell us what you did and, for compile problems, attach the log." />
          <LinkCard icon={Lightbulb} title="Request a feature" href={FEATURE_URL}
            text="Missing something you used in Overleaf or another editor? Suggest it." />
          <LinkCard icon={Github} title="Source code" href={REPO_URL}
            text="TexOwl is open source. Read the code, follow development or contribute." />
          <LinkCard icon={Heart} tint="text-good" title="What's new" href={`${REPO_URL}/releases`}
            text="Release notes for every version of TexOwl." />
        </div>
      </section>

      {/* Open .tex files with TexOwl */}
      {desktop && info && <FileAssociationCard platform={info.platform} />}

      {/* Legal notices (AGPL section 5(d)) */}
      <section className="rounded-2xl border border-line bg-panel p-6 text-sm text-muted">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-muted"><Scale size={14} /> Licence</h2>
        <p className="text-ink">TexOwl by Ripon Chandra Malo and Matily</p>
        <p>Copyright © 2026 Ripon Chandra Malo and Matily (matily.org)</p>
        <p className="mt-3">Free to use for any purpose, including commercial work. The documents you write belong to you.</p>
        <p className="mt-3">
          TexOwl is free software under the GNU Affero General Public License v3, with the additional terms in the NOTICE file.
          It comes with ABSOLUTELY NO WARRANTY. If you copy or change TexOwl's code, the licence asks you to credit
          TexOwl, mark your changes and share your source.
        </p>
        <p className="mt-3">
          The desktop app includes Node.js (MIT licence) and, on Windows, Git for Windows (GNU GPL v2). TeX distributions
          such as MiKTeX, TeX Live and MacTeX are separate programs with their own licences.
        </p>
        <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1">
          <button onClick={() => openExternal(`${REPO_URL}/blob/main/LICENSE`)} className="font-semibold text-accent hover:underline">GNU AGPL v3</button>
          <button onClick={() => openExternal(`${REPO_URL}/blob/main/NOTICE`)} className="font-semibold text-accent hover:underline">NOTICE</button>
          <button onClick={() => openExternal(REPO_URL)} className="font-semibold text-accent hover:underline">Source code</button>
        </div>
      </section>
    </div>
  );
}
