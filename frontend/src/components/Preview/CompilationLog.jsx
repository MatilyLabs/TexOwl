import React, { useEffect, useMemo, useState } from 'react';
import { visibleLogEntries } from './logEntries.js';

// One line of the compile log. Entries with a project file and a line are
// buttons that open the file at that line.
function LogEntry({ log, onJump }) {
  const where = log.file
    ? `${log.file}${log.line != null ? `:${log.line}` : ''}`
    : (log.line != null ? `line ${log.line}` : null);
  const canJump = Boolean(onJump && log.file && log.line != null);
  const tone = log.type === 'error' ? 'text-danger font-medium' : 'text-warn';
  const body = (
    <>
      <span className="opacity-75 mr-2">[{log.type.toUpperCase()}]</span>
      {where && <span className={`mr-2 ${canJump ? 'underline decoration-dotted underline-offset-2' : 'opacity-75'}`}>{where}</span>}
      {log.message}
    </>
  );
  if (!canJump) return <li className={tone}>{body}</li>;
  return (
    <li className={tone}>
      <button
        type="button"
        onClick={() => onJump(log)}
        title={`Go to ${log.file}, line ${log.line}`}
        className="text-left w-full rounded px-1 -mx-1 hover:bg-sel focus:outline-none focus-visible:ring-1 focus-visible:ring-accent cursor-pointer"
      >
        {body}
      </button>
    </li>
  );
}

export default function CompilationLog({ logs, onJump }) {
  // A log of thousands of warnings is cut short (errors are always kept);
  // "Show all" draws the rest. A new compile starts cut short again.
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setShowAll(false); }, [logs]);
  const { entries, hidden } = useMemo(
    () => (showAll ? { entries: logs || [], hidden: 0 } : visibleLogEntries(logs)),
    [logs, showAll],
  );

  if (!logs || logs.length === 0) return null;

  return (
    <div className="h-32 border-t border-line bg-panel overflow-y-auto font-mono text-xs px-4 py-2 flex-shrink-0">
      <h4 className="font-semibold text-ink mb-2 sticky top-0 bg-panel pb-1 border-b border-line">
        Compilation Log
      </h4>
      <ul className="space-y-1 pb-4">
        {entries.map((log, i) => (
          <LogEntry key={i} log={log} onJump={onJump} />
        ))}
        {hidden > 0 && (
          <li className="text-muted">
            {hidden.toLocaleString()} more {hidden === 1 ? 'message is' : 'messages are'} not shown.{' '}
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="underline decoration-dotted underline-offset-2 hover:text-ink cursor-pointer"
            >
              Show all {logs.length.toLocaleString()}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
