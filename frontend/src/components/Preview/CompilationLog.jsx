import React from 'react';

export default function CompilationLog({ logs }) {
  if (!logs || logs.length === 0) return null;

  return (
    <div className="h-32 border-t border-line bg-panel overflow-y-auto font-mono text-xs px-4 py-2 flex-shrink-0">
      <h4 className="font-semibold text-ink mb-2 sticky top-0 bg-panel pb-1 border-b border-line">
        Compilation Log
      </h4>
      <ul className="space-y-1 pb-4">
        {logs.map((log, i) => (
          <li key={i} className={log.type === 'error' ? 'text-danger font-medium' : 'text-warn'}>
            <span className="opacity-75 mr-2">[{log.type.toUpperCase()}]</span>
            {log.line != null && <span className="opacity-75 mr-2">L{log.line}</span>}
            {log.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
