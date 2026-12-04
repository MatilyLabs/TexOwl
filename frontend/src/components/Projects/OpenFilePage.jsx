import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Copy, FileText, FolderOpen, Loader2 } from 'lucide-react';
import api from '../../services/api.js';

const errorMessage = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const fileName = (p) => String(p || '').split(/[\\/]/).pop();

/**
 * Opens a .tex file from the computer: its existing project, its folder as a
 * new project, or (when the folder holds more than one document) a copy.
 * Reached with navigate('/app/open', { state: { path } }).
 */
export default function OpenFilePage() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const filePath = typeof state?.path === 'string' ? state.path : null;
  const [phase, setPhase] = useState('opening'); // opening | choose | error
  const [problem, setProblem] = useState(null);
  const started = useRef(null);

  const open = useCallback(async (mode = 'auto') => {
    setPhase('opening');
    try {
      const res = await api.post('/projects/open-file', { path: filePath, mode });
      const project = res.data.data;
      navigate(`/app/editor/${project.id}`, { replace: true, state: { file: res.data.file } });
    } catch (err) {
      if (err?.response?.status === 409 && err.response.data?.code === 'OPEN_AS_COPY') {
        setProblem(err.response.data);
        setPhase('choose');
      } else {
        setProblem({ message: errorMessage(err, 'TexOwl could not open this file.') });
        setPhase('error');
      }
    }
  }, [filePath, navigate]);

  useEffect(() => {
    // Once per file (React may run effects twice in development).
    if (!filePath || started.current === filePath) return;
    started.current = filePath;
    open();
  }, [filePath, open]);

  if (!filePath) return <Navigate to="/app/dashboard" replace />;

  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-line bg-panel p-8">
      <div className="mb-6 flex items-center gap-3">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-sel text-accent"><FileText size={20} /></span>
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold text-ink">{fileName(filePath)}</h1>
          <p className="truncate font-mono text-xs text-muted" title={filePath}>{filePath}</p>
        </div>
      </div>

      {phase === 'opening' && (
        <p className="flex items-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin text-accent" /> Opening…</p>
      )}

      {phase === 'choose' && (
        <div className="space-y-5">
          <p className="text-sm text-muted">
            This file is in <span className="font-mono text-ink">{problem.folder}</span>, which TexOwl does not open as a
            project because {problem.reason === 'too-big' ? 'it is too big' : problem.reason === 'contains-projects' ? 'it contains other TexOwl projects' : 'it holds more than one document'}.
          </p>
          <p className="text-sm text-muted">
            Tip: keep each document in its own folder (with its figures and .bib files), then open it again to edit it where it is.
          </p>
          <div className="flex flex-wrap gap-3">
            <button onClick={() => open('copy')} className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-bold text-accent-ink hover:bg-accent-hi">
              <Copy size={16} /> Copy this file into a new project
            </button>
            <button onClick={() => navigate('/app/dashboard', { replace: true })} className="rounded-xl border border-line px-5 py-2.5 text-sm font-semibold text-ink hover:bg-sel">
              Cancel
            </button>
          </div>
          <p className="flex items-start gap-2 text-xs text-muted">
            <FolderOpen size={14} className="mt-px flex-shrink-0" />
            The copy is kept in TexOwl&apos;s projects folder. The original file is not changed.
          </p>
        </div>
      )}

      {phase === 'error' && (
        <div className="space-y-5">
          <p className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-ink">
            <AlertTriangle size={16} className="mt-0.5 flex-shrink-0 text-warn" /> {problem.message}
          </p>
          <button onClick={() => navigate('/app/dashboard', { replace: true })} className="rounded-xl border border-line px-5 py-2.5 text-sm font-semibold text-ink hover:bg-sel">
            Back to the dashboard
          </button>
        </div>
      )}
    </div>
  );
}
