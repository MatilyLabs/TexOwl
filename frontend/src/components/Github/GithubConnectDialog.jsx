import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Github, Loader2, ShieldCheck, X,
} from 'lucide-react';
import {
  announceGithubChange, cancelGithubSignIn, getGithubStatus, pollGithubSignIn, startGithubSignIn,
} from '../../services/github.js';
import { openExternal } from '../../services/desktop.js';

const errorMessage = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

/**
 * "Sign in with GitHub" (device flow): TexOwl shows a code, the user enters it
 * on github.com in their browser, and the dialog closes itself once GitHub
 * confirms. onConnected(status) receives the new connection state.
 */
export default function GithubConnectDialog({ open, onClose, onConnected }) {
  const [phase, setPhase] = useState('starting'); // starting | code | connected | denied | expired | error
  const [flow, setFlow] = useState(null);
  const [user, setUser] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const flowRef = useRef(null);
  // Kept in a ref so a new callback from the parent does not restart the sign-in.
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const stopPolling = () => {
    clearTimeout(timer.current);
    timer.current = null;
  };

  const poll = useCallback((id, interval) => {
    stopPolling();
    timer.current = setTimeout(async () => {
      try {
        const r = await pollGithubSignIn(id);
        if (flowRef.current?.id !== id) return; // dialog restarted or closed
        if (r.state === 'connected') {
          flowRef.current = null;
          setUser(r.user);
          setPhase('connected');
          const status = await getGithubStatus().catch(() => ({ connected: true, user: r.user }));
          announceGithubChange(status);
          onConnectedRef.current?.(status);
        } else if (r.state === 'pending') {
          poll(id, r.interval || interval);
        } else {
          flowRef.current = null;
          setPhase(r.state); // denied | expired
        }
      } catch (err) {
        if (flowRef.current?.id !== id) return;
        // A dropped request is not fatal: try again at the next interval.
        if (!err.response) poll(id, interval);
        else { setError(errorMessage(err, 'GitHub sign-in failed.')); setPhase('error'); }
      }
    }, interval * 1000);
  }, []);

  const start = useCallback(async () => {
    stopPolling();
    setPhase('starting'); setError(null); setCopied(false); setUser(null);
    try {
      const f = await startGithubSignIn();
      flowRef.current = f;
      setFlow(f);
      setPhase('code');
      poll(f.id, f.interval);
    } catch (err) {
      setError(errorMessage(err, 'TexOwl could not start the GitHub sign-in.'));
      setPhase('error');
    }
  }, [poll]);

  useEffect(() => {
    if (open) start();
    return () => {
      stopPolling();
      if (flowRef.current) cancelGithubSignIn(flowRef.current.id);
      flowRef.current = null;
    };
  }, [open, start]);

  if (!open) return null;

  const copyAndOpen = async () => {
    try { await navigator.clipboard.writeText(flow.userCode); setCopied(true); } catch { /* the code is on screen */ }
    openExternal(flow.verificationUri);
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="gh-connect-title">
      <div className="relative w-full max-w-md rounded-3xl border border-line bg-panel p-8 shadow-2xl">
        <button onClick={onClose} className="absolute right-5 top-5 rounded-full p-1.5 text-muted hover:bg-sel hover:text-ink" title="Close">
          <X size={18} />
        </button>

        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-ink text-panel"><Github size={22} /></span>
          <div>
            <h2 id="gh-connect-title" className="text-lg font-bold text-ink">Connect GitHub</h2>
            <p className="text-xs text-muted">Import your repositories, and push projects when you choose to.</p>
          </div>
        </div>

        {phase === 'starting' && (
          <p className="flex items-center gap-2 py-8 text-sm text-muted"><Loader2 size={16} className="animate-spin text-accent" /> Asking GitHub for a sign-in code…</p>
        )}

        {phase === 'code' && flow && (
          <div className="space-y-5">
            <ol className="space-y-1.5 text-sm text-muted">
              <li><b className="text-ink">1.</b> Copy this code and open GitHub in your browser.</li>
              <li><b className="text-ink">2.</b> Paste the code and approve <b className="text-ink">TexOwl</b>.</li>
            </ol>
            <div className="rounded-2xl border border-line bg-well py-5 text-center">
              <span className="select-all font-mono text-3xl font-bold tracking-[0.25em] text-ink">{flow.userCode}</span>
            </div>
            <button
              onClick={copyAndOpen}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-bold text-accent-ink hover:bg-accent-hi"
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'Code copied, GitHub opened' : 'Copy code and open GitHub'}
              <ExternalLink size={14} className="opacity-70" />
            </button>
            <p className="flex items-center justify-center gap-2 text-xs text-muted">
              <Loader2 size={12} className="animate-spin" /> Waiting for you to approve on github.com…
            </p>
          </div>
        )}

        {phase === 'connected' && (
          <div className="space-y-5 py-2 text-center">
            <CheckCircle2 size={40} className="mx-auto text-good" />
            <div>
              <p className="font-bold text-ink">Connected as @{user?.login}</p>
              <p className="mt-1 text-sm text-muted">Your private repositories now import directly, and projects can be pushed to GitHub.</p>
            </div>
            <button onClick={onClose} className="rounded-xl bg-accent px-6 py-2.5 text-sm font-bold text-accent-ink hover:bg-accent-hi">Done</button>
          </div>
        )}

        {(phase === 'denied' || phase === 'expired' || phase === 'error') && (
          <div className="space-y-5">
            <p className="flex items-start gap-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-ink">
              <AlertTriangle size={16} className="mt-0.5 flex-shrink-0 text-warn" />
              {phase === 'denied' && 'The sign-in was cancelled on GitHub.'}
              {phase === 'expired' && 'The code expired before it was used.'}
              {phase === 'error' && error}
            </p>
            <button onClick={start} className="w-full rounded-xl border border-line px-5 py-2.5 text-sm font-bold text-ink hover:bg-sel">Try again</button>
          </div>
        )}

        <p className="mt-6 flex items-start gap-2 border-t border-line pt-4 text-[11px] leading-4 text-muted">
          <ShieldCheck size={14} className="mt-px flex-shrink-0" />
          TexOwl downloads only the repositories you choose to import, and changes a repository only when you push a project to it. The sign-in stays on this computer, encrypted with a key in your system keychain.
        </p>
      </div>
    </div>
  );
}
