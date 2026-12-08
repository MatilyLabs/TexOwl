import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Copy, Download, Loader2, Package, X, XCircle } from 'lucide-react';
import { useSettingsStore } from '../../store/settingsStore.js';
import JobConsole from '../Setup/JobConsole.jsx';
import { errorMessage, resolvePackages, startPackageInstall, useTexJob } from '../Setup/texApi.js';

/**
 * Shown under the PDF when a compile failed because package files are
 * missing. Looks up which packages contain them, then installs them
 * (automatically or after a click, per the user's setting) and recompiles.
 */
export default function MissingPackagesCard({ missingFiles, onRecompile }) {
  const mode = useSettingsStore((s) => s.missingPackages);
  const [results, setResults] = useState(null);
  const [canInstall, setCanInstall] = useState(false);
  const [error, setError] = useState(null);
  const [jobId, setJobId] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  const files = missingFiles.map((m) => m.file);
  const installable = (results || []).filter((r) => r.package && !r.installed);
  const packages = [...new Set(installable.map((r) => r.package))];

  const install = async (list = packages) => {
    setError(null);
    try {
      const job = await startPackageInstall(list);
      setJobId(job.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  useEffect(() => {
    let cancelled = false;
    resolvePackages(files)
      .then((data) => {
        if (cancelled) return;
        setResults(data.results);
        setCanInstall(data.canInstall);
        const toInstall = [...new Set(data.results.filter((r) => r.package && !r.installed).map((r) => r.package))];
        if (mode === 'always' && data.canInstall && toInstall.length) install(toInstall);
      })
      .catch((err) => { if (!cancelled) setError(errorMessage(err)); });
    return () => { cancelled = true; };
    // Runs again when the list of files changes, not on every render.
  }, [files.join('|')]);

  const job = useTexJob(jobId, { onDone: (j) => { if (j.status === 'succeeded') onRecompile(); } });

  if (dismissed || !missingFiles.length) return null;

  return (
    <div className="border-t border-line bg-panel px-4 py-3 text-sm flex-shrink-0 max-h-72 overflow-y-auto">
      <div className="flex items-start gap-3">
        <Package size={16} className="text-accent mt-0.5 flex-shrink-0" />
        <div className="flex-1 min-w-0 space-y-2">
          <p className="font-semibold text-ink">
            {packages.length
              ? `This document needs ${packages.length === 1 ? 'a package' : `${packages.length} packages`} that ${packages.length === 1 ? 'isn\'t' : 'aren\'t'} installed`
              : 'This document needs files that TeX could not find'}
          </p>

          {!results && !error && (
            <p className="text-xs text-muted inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Looking up {files.join(', ')}…</p>
          )}

          {results && (
            <ul className="space-y-1">
              {results.map((r) => (
                <li key={r.file} className="text-xs flex items-start gap-2">
                  {r.package
                    ? <span className="font-mono text-ink">{r.package}</span>
                    : <XCircle size={12} className="text-danger mt-0.5 flex-shrink-0" />}
                  <span className="text-muted">
                    {r.package
                      ? (r.installed ? `is installed but ${r.file} was not found. Try Recompile from scratch.` : `provides ${r.file}`)
                      : <><span className="font-mono text-ink">{r.file}</span>: {r.error}</>}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {job && (
            <div className="space-y-2">
              <p className="text-xs inline-flex items-center gap-1.5">
                {job.status === 'running' && <><Loader2 size={12} className="animate-spin text-accent" /> Installing… TexOwl recompiles when it finishes.</>}
                {job.status === 'succeeded' && <><CheckCircle2 size={12} className="text-good" /> Installed. Recompiling…</>}
                {['failed', 'cancelled'].includes(job.status) && <><XCircle size={12} className="text-danger" /> {job.failure?.message || 'The install did not finish.'}</>}
              </p>
              {job.failure?.command && (
                <div className="flex items-center gap-2 bg-well border border-line rounded-lg px-3 py-1.5">
                  <code className="text-xs font-mono flex-1 select-all">{job.failure.command}</code>
                  <button onClick={() => navigator.clipboard?.writeText(job.failure.command)} title="Copy command" className="text-muted hover:text-ink"><Copy size={12} /></button>
                </div>
              )}
              <JobConsole job={job} compact />
            </div>
          )}

          {!job && results && packages.length > 0 && (
            canInstall && mode !== 'never' ? (
              <div className="flex items-center gap-3 pt-1">
                <button
                  onClick={() => install()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hi"
                >
                  <Download size={12} /> Install and recompile
                </button>
                <Link to="/app/setup" className="text-xs text-muted hover:text-ink">Always install automatically…</Link>
              </div>
            ) : (
              <p className="text-xs text-muted">
                {mode === 'never' ? 'Automatic installs are turned off. ' : 'TexOwl cannot install packages into this TeX installation. '}
                <Link to="/app/setup" className="text-accent hover:underline">Open TeX setup</Link>
              </p>
            )
          )}
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
        <button onClick={() => setDismissed(true)} title="Dismiss" className="text-muted hover:text-ink flex-shrink-0"><X size={14} /></button>
      </div>
    </div>
  );
}
