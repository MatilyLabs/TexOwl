import React, { useEffect, useRef } from 'react';
import { CheckCircle2, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react';
import { cancelTexJob } from './texApi.js';

const STEP_ICON = {
  done: <CheckCircle2 size={14} className="text-good" />,
  running: <Loader2 size={14} className="text-accent animate-spin" />,
  failed: <XCircle size={14} className="text-danger" />,
  skipped: <MinusCircle size={14} className="text-muted" />,
  pending: <Circle size={14} className="text-muted/60" />,
};

/** Steps and live output of an install job, terminal style. */
export default function JobConsole({ job, compact = false }) {
  const outRef = useRef(null);
  useEffect(() => {
    if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight;
  }, [job?.output]);

  if (!job) return null;
  return (
    <div className="space-y-3">
      {!compact && (
        <ol className="space-y-1.5">
          {job.steps.map((s, i) => (
            <li key={i} className="flex items-center gap-2 text-sm">
              {STEP_ICON[s.status] || STEP_ICON.pending}
              <span className={s.status === 'pending' ? 'text-muted' : 'text-ink'}>{s.title}</span>
            </li>
          ))}
        </ol>
      )}
      <pre
        ref={outRef}
        className={`bg-well border border-line rounded-lg p-3 font-mono text-[11px] leading-relaxed text-muted overflow-auto whitespace-pre-wrap break-all ${compact ? 'max-h-28' : 'max-h-64'}`}
      >
        {job.output.trim() || 'Starting…'}
      </pre>
      {job.status === 'running' && (
        <button
          onClick={() => cancelTexJob(job.id)}
          className="text-xs font-semibold text-muted hover:text-danger"
        >
          Cancel
        </button>
      )}
    </div>
  );
}
