import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Copy, Download, ExternalLink, Loader2, Package,
  RefreshCw, ShieldCheck, Terminal, WifiOff, XCircle,
} from 'lucide-react';
import { useSettingsStore } from '../../store/settingsStore.js';
import JobConsole from './JobConsole.jsx';
import { SETUP_SEEN_KEY } from './SetupGuide.jsx';
import {
  errorMessage, fetchTexStatus, startCommonPackages, startPackageInstall, startTexFix, startTexInstall, useTexJob,
} from './texApi.js';

const markSetupSeen = () => { try { localStorage.setItem(SETUP_SEEN_KEY, '1'); } catch { /* ignore */ } };

const copyText = (text) => navigator.clipboard?.writeText(text).catch(() => {});

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => { copyText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
      title="Copy command"
      className="flex-shrink-0 text-muted hover:text-ink p-1 rounded"
    >
      {copied ? <CheckCircle2 size={14} className="text-good" /> : <Copy size={14} />}
    </button>
  );
}

const STATUS = {
  ready: {
    icon: <CheckCircle2 size={30} />, tone: 'text-good', ring: 'border-good/40 bg-good/10',
    title: 'Your computer is ready',
  },
  almost: {
    icon: <AlertTriangle size={30} />, tone: 'text-warn', ring: 'border-warn/40 bg-warn/10',
    title: 'Almost ready',
  },
  missing: {
    icon: <XCircle size={30} />, tone: 'text-danger', ring: 'border-danger/40 bg-danger/10',
    title: 'No TeX found on this computer',
  },
};

function StatusCard({ report, onRecheck, checking, onStart }) {
  const s = STATUS[report.status];
  const errors = report.issues.filter((i) => i.severity === 'error').length;
  const subtitle = report.status === 'ready'
    ? `${report.dist.name} ${report.dist.version || ''} · a test document compiled in ${(report.smokeTest.durationMs / 1000).toFixed(1)} s`
    : report.status === 'almost'
      ? `${report.dist.name} ${report.dist.version || ''} is installed, but ${errors} ${errors === 1 ? 'thing needs' : 'things need'} fixing before documents compile.`
      : 'TexOwl needs a TeX distribution to turn your source into a PDF. Choose a package below and TexOwl will help you install it.';
  return (
    <section className={`rounded-2xl border ${s.ring} p-6`}>
      <div className="flex items-start gap-4">
        <div className={`${s.tone} flex-shrink-0`}>{s.icon}</div>
        <div className="flex-1 min-w-0">
          <h2 className="text-xl font-bold text-ink">{s.title}</h2>
          <p className="text-sm text-muted mt-1">{subtitle}</p>
          {report.tools && report.status !== 'missing' && (
            <div className="flex flex-wrap gap-1.5 mt-4">
              {report.tools.map((t) => (
                <span
                  key={t.name}
                  title={t.version || (t.found ? 'installed but does not start' : 'not installed')}
                  className={`inline-flex items-center gap-1 text-xs font-mono px-2 py-1 rounded-md border ${
                    t.runs ? 'border-line text-ink bg-panel' : 'border-danger/40 text-danger bg-danger/5'
                  }`}
                >
                  {t.runs ? <CheckCircle2 size={11} className="text-good" /> : <XCircle size={11} />}
                  {t.name}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-2 flex-shrink-0">
          {report.status === 'ready' && (
            <button onClick={onStart} className="px-4 py-2 rounded-lg bg-accent text-accent-ink font-semibold text-sm hover:bg-accent-hi">
              Start writing
            </button>
          )}
          <button
            onClick={onRecheck}
            disabled={checking}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink disabled:opacity-50"
          >
            <RefreshCw size={12} className={checking ? 'animate-spin' : ''} /> Check again
          </button>
        </div>
      </div>
    </section>
  );
}

function IssueList({ report, onJob, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  // "No TeX found" is already the headline of the status card
  const issues = report.issues.filter((i) => i.id !== 'no-tex');
  if (!issues.length) return null;

  const runFix = async (issue) => {
    setBusy(issue.id); setError(null);
    try {
      if (issue.fix.type === 'packages') {
        onJob(await startPackageInstall(issue.fix.packages));
      } else {
        const result = await startTexFix(issue.fix.action);
        if (result?.id) onJob(result); else onChanged();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-panel divide-y divide-line">
      {issues.map((issue) => (
        <div key={issue.id} className="flex items-start gap-3 p-4">
          {issue.severity === 'error'
            ? <XCircle size={16} className="text-danger mt-0.5 flex-shrink-0" />
            : <AlertTriangle size={16} className="text-warn mt-0.5 flex-shrink-0" />}
          <div className="flex-1 min-w-0">
            <p className="text-sm text-ink">{issue.message}</p>
            {issue.severity === 'warning' && <p className="text-xs text-muted mt-0.5">Optional. Most documents compile without it.</p>}
            {issue.detail && (
              <details className="mt-2">
                <summary className="text-xs text-muted cursor-pointer">Show the compiler output</summary>
                <pre className="mt-2 bg-well border border-line rounded-lg p-2 text-[11px] font-mono text-muted whitespace-pre-wrap max-h-40 overflow-auto">{issue.detail}</pre>
              </details>
            )}
          </div>
          {issue.fix && (issue.fix.type === 'link' ? (
            <a href={issue.fix.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline flex-shrink-0">
              {issue.fix.label} <ExternalLink size={11} />
            </a>
          ) : (issue.fix.type !== 'packages' || report.canInstallPackages) && (
            <button
              onClick={() => runFix(issue)}
              disabled={Boolean(busy)}
              className="px-3 py-1.5 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hi disabled:opacity-50 flex-shrink-0 inline-flex items-center gap-1.5"
            >
              {busy === issue.id && <Loader2 size={12} className="animate-spin" />} {issue.fix.label}
            </button>
          ))}
        </div>
      ))}
      {error && <p className="p-4 text-xs text-danger">{error}</p>}
    </section>
  );
}

function PlanStep({ step, index }) {
  return (
    <li className="flex gap-3">
      <span className="w-5 h-5 rounded-full bg-sel text-[11px] font-bold text-muted flex items-center justify-center flex-shrink-0 mt-0.5">{index + 1}</span>
      <div className="flex-1 min-w-0">
        <p className="text-sm text-ink flex items-center gap-2">
          {step.title}
          {step.kind === 'manual' && !step.link && (
            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-warn/15 text-warn">Your terminal</span>
          )}
        </p>
        {step.link ? (
          <a href={step.display} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline mt-1">
            {step.display} <ExternalLink size={11} />
          </a>
        ) : (
          <div className="flex items-center gap-2 mt-1.5 bg-well border border-line rounded-lg px-3 py-1.5">
            <Terminal size={12} className="text-muted flex-shrink-0" />
            <code className="text-xs font-mono text-ink flex-1 break-all select-all">{step.display}</code>
            <CopyButton text={step.display} />
          </div>
        )}
      </div>
    </li>
  );
}

function PlanChooser({ report, onJob, defaultPlan = 'lite', heading, choices = ['lite', 'full'] }) {
  const [choice, setChoice] = useState(defaultPlan);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(false);
  const plans = report.plans;
  const plan = plans[choice];
  const runnable = plan.steps.every((s) => s.kind === 'run');

  const install = async () => {
    setStarting(true); setError(null);
    try {
      onJob(await startTexInstall(choice));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-panel p-6 space-y-5">
      <h3 className="text-base font-bold text-ink">{heading}</h3>
      <div className={`grid gap-3 ${choices.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {choices.map((id) => {
          const p = plans[id];
          const active = choice === id;
          return (
            <button
              key={id}
              onClick={() => setChoice(id)}
              className={`text-left rounded-xl border p-4 transition-colors ${active ? 'border-accent bg-accent/10 ring-1 ring-accent' : 'border-line hover:bg-sel'}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-ink">{p.title}</span>
                {id === 'lite' && choices.length > 1 && <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent text-accent-ink">Recommended</span>}
              </div>
              <p className="text-xs text-muted mt-1">{p.distribution}</p>
              <p className="text-sm text-ink mt-3">{p.summary}</p>
              <dl className="mt-3 space-y-1 text-xs">
                <div className="flex gap-2"><dt className="text-muted w-14">Size</dt><dd className="text-ink">{p.size}</dd></div>
                <div className="flex gap-2"><dt className="text-muted w-14">Time</dt><dd className="text-ink">{p.time}</dd></div>
                <div className="flex gap-2">
                  <dt className="text-muted w-14">Offline</dt>
                  <dd className="text-ink inline-flex items-center gap-1">
                    {p.offline ? 'Yes, once installed' : <><WifiOff size={11} className="text-muted" /> New packages need internet</>}
                  </dd>
                </div>
              </dl>
            </button>
          );
        })}
      </div>

      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-muted mb-3">
          {runnable ? 'TexOwl will run these steps' : 'Steps'}
        </p>
        <ol className="space-y-3">{plan.steps.map((s, i) => <PlanStep key={i} step={s} index={i} />)}</ol>
        {plan.notes?.map((n) => <p key={n} className="text-xs text-muted mt-3">{n}</p>)}
      </div>

      <div className="flex items-start gap-2 text-xs text-muted bg-well border border-line rounded-lg p-3">
        <ShieldCheck size={14} className="text-good flex-shrink-0 mt-0.5" />
        <span>
          Everything comes from official {plan.license.name} sources{plan.steps.some((st) => /^(winget|brew|sudo apt|sudo dnf|sudo pacman)/.test(st.display)) ? ", through your system's package manager" : ''}.
          {runnable
            ? ' TexOwl runs only the commands shown above, without administrator rights.'
            : ' These steps need your password, so you run them in your own terminal. TexOwl never sees your password.'}
        </span>
      </div>

      {runnable ? (
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="accent-[rgb(var(--accent))]" />
            I accept the{' '}
            <a href={plan.license.url} target="_blank" rel="noreferrer" className="text-accent hover:underline" onClick={(e) => e.stopPropagation()}>
              {plan.license.name} license
            </a>
          </label>
          <button
            onClick={install}
            disabled={!accepted || starting}
            className="ml-auto inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-accent-ink font-semibold text-sm hover:bg-accent-hi disabled:opacity-50"
          >
            {starting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Install {plan.title}
          </button>
        </div>
      ) : (
        <p className="text-sm text-ink">When the steps above are done, press <span className="font-semibold">Check again</span> at the top.</p>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </section>
  );
}

function Preferences({ report, onJob }) {
  const missingPackages = useSettingsStore((s) => s.missingPackages);
  const setMissingPackages = useSettingsStore((s) => s.setMissingPackages);
  const [note, setNote] = useState(null);
  const options = [
    { id: 'always', label: 'Install automatically' },
    { id: 'ask', label: 'Ask me' },
    { id: 'never', label: 'Don\'t install' },
  ];

  const common = async () => {
    setNote(null);
    try {
      const result = await startCommonPackages();
      if (result.id) onJob(result);
      else setNote(`All ${result.alreadyInstalled} common packages are already installed.`);
    } catch (err) {
      setNote(errorMessage(err));
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-panel p-6 space-y-5">
      <div>
        <h3 className="text-base font-bold text-ink">When a document needs a package you don't have</h3>
        <p className="text-xs text-muted mt-1">
          {report.dist?.kind === 'miktex'
            ? 'MiKTeX downloads most packages during the compile by itself. TexOwl steps in when that fails, for example when you were offline.'
            : 'TexOwl finds the package that contains the missing file and installs it.'}
        </p>
        <div className="inline-flex mt-3 rounded-lg border border-line p-0.5 bg-well">
          {options.map((o) => (
            <button
              key={o.id}
              onClick={() => setMissingPackages(o.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md ${missingPackages === o.id ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      {report.canInstallPackages && (
        <div className="flex items-center gap-4 pt-5 border-t border-line">
          <Package size={18} className="text-muted flex-shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-ink">Working offline soon?</p>
            <p className="text-xs text-muted">Download the packages most papers, theses and posters use: TikZ, pgfplots, biblatex, siunitx, chemistry, tables and more.</p>
          </div>
          <button onClick={common} className="px-3 py-1.5 rounded-lg border border-line text-xs font-semibold text-ink hover:bg-sel flex-shrink-0">
            Download common packages
          </button>
        </div>
      )}
      {note && <p className="text-xs text-muted">{note}</p>}
    </section>
  );
}

export default function TexSetupPage() {
  const navigate = useNavigate();
  const [report, setReport] = useState(null);
  const [checking, setChecking] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [jobId, setJobId] = useState(null);

  const check = useCallback(async (refresh) => {
    setChecking(true); setLoadError(null);
    try {
      const r = await fetchTexStatus({ refresh });
      setReport(r);
      try { sessionStorage.setItem('texowl-doctor', JSON.stringify(r)); } catch { /* ignore */ }
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not reach the TexOwl backend.'));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { check(false); }, [check]);

  const job = useTexJob(jobId, { onDone: (j) => { if (j.status === 'succeeded') check(true); } });
  const start = () => { markSetupSeen(); navigate('/app/dashboard'); };

  return (
    <div className="space-y-6">
        {!report && !loadError && (
          <div className="rounded-2xl border border-line bg-panel p-8 flex items-center gap-4">
            <Loader2 size={24} className="animate-spin text-accent" />
            <div>
              <p className="font-semibold">Checking your computer…</p>
              <p className="text-sm text-muted">TexOwl looks for a TeX installation and compiles a short test document. This takes a few seconds.</p>
            </div>
          </div>
        )}
        {loadError && (
          <div className="rounded-2xl border border-danger/40 bg-danger/10 p-6 text-sm">
            <p className="font-semibold text-danger">{loadError}</p>
            <button onClick={() => check(true)} className="mt-3 text-accent font-semibold hover:underline">Try again</button>
          </div>
        )}

        {report && (
          <>
            <StatusCard report={report} checking={checking} onRecheck={() => check(true)} onStart={start} />

            {job && (
              <section className="rounded-2xl border border-line bg-panel p-6 space-y-4">
                <div className="flex items-center gap-2">
                  {job.status === 'running' && <Loader2 size={16} className="animate-spin text-accent" />}
                  {job.status === 'succeeded' && <CheckCircle2 size={16} className="text-good" />}
                  {['failed', 'cancelled'].includes(job.status) && <XCircle size={16} className="text-danger" />}
                  <h3 className="text-base font-bold">{job.title}</h3>
                  <span className="text-xs text-muted ml-auto">
                    {job.status === 'running' ? 'Running…' : job.status === 'succeeded' ? 'Done' : job.status === 'cancelled' ? 'Cancelled' : 'Failed'}
                  </span>
                </div>
                {job.failure && (
                  <div className="text-sm text-ink bg-warn/10 border border-warn/40 rounded-lg p-3">
                    <p>{job.failure.message}</p>
                    {job.failure.command && (
                      <div className="flex items-center gap-2 mt-2 bg-well border border-line rounded-lg px-3 py-1.5">
                        <code className="text-xs font-mono flex-1 select-all">{job.failure.command}</code>
                        <CopyButton text={job.failure.command} />
                      </div>
                    )}
                  </div>
                )}
                <JobConsole job={job} />
                {job.status !== 'running' && (
                  <button onClick={() => setJobId(null)} className="text-xs font-semibold text-muted hover:text-ink">Close</button>
                )}
              </section>
            )}

            <IssueList report={report} onJob={(j) => setJobId(j.id)} onChanged={() => check(true)} />

            {report.status === 'missing' && (
              <PlanChooser report={report} onJob={(j) => setJobId(j.id)} heading="Choose a package" />
            )}

            {report.status !== 'missing' && <Preferences report={report} onJob={(j) => setJobId(j.id)} />}

            {report.status !== 'missing' && report.dist?.kind === 'miktex' && (
              <details className="rounded-2xl border border-line bg-panel p-6 group">
                <summary className="cursor-pointer text-sm font-semibold text-ink">Install every package for offline use (Full)</summary>
                <div className="mt-5">
                  <PlanChooser report={report} onJob={(j) => setJobId(j.id)} defaultPlan="full" choices={['full']} heading="Upgrade your installation" />
                </div>
              </details>
            )}

            <p className="text-xs text-muted text-center">
              {report.os} · Node {report.node}
              {report.addedToPath && <> · found TeX in {report.addedToPath}</>}
            </p>
          </>
        )}
    </div>
  );
}
