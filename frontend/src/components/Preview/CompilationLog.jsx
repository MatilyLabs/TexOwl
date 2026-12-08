import React, { useEffect, useMemo, useRef, useState } from 'react';
import { visibleLogEntries } from './logEntries.js';

// The log's height is the user's to choose, like the width of the editor and
// the PDF: drag its top edge, or use the arrow keys on it. Kept across
// sessions; double-click goes back to the default.
const HEIGHT_KEY = 'texowl-log-height';
const DEFAULT_HEIGHT = 128;
const MIN_HEIGHT = 64;
const KEY_STEP = 24;
const PDF_KEPT_VISIBLE = 120; // the preview above never shrinks below this

function storedHeight() {
  try {
    const saved = Number.parseInt(localStorage.getItem(HEIGHT_KEY), 10);
    if (saved >= MIN_HEIGHT) return saved;
  } catch { /* private mode etc. */ }
  return DEFAULT_HEIGHT;
}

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

  const [height, setHeight] = useState(storedHeight);
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef(null);

  // The tallest the log may be inside its pane right now.
  const tallest = () => {
    const pane = panelRef.current?.parentElement?.getBoundingClientRect();
    return pane ? Math.max(MIN_HEIGHT, pane.height - PDF_KEPT_VISIBLE) : DEFAULT_HEIGHT;
  };
  const clamp = (value) => Math.round(Math.min(tallest(), Math.max(MIN_HEIGHT, value)));

  useEffect(() => {
    if (!dragging) return undefined;
    const onMove = (event) => {
      const pane = panelRef.current?.parentElement?.getBoundingClientRect();
      if (!pane) return;
      const y = event.touches ? event.touches[0].clientY : event.clientY;
      setHeight(clamp(pane.bottom - y)); // the log sits at the bottom of its pane
    };
    const onUp = () => setDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove);
    window.addEventListener('touchend', onUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'row-resize';
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [dragging]);

  // Remembered once the drag ends (and after each key press).
  useEffect(() => {
    if (dragging) return;
    try { localStorage.setItem(HEIGHT_KEY, String(height)); } catch { /* ignore */ }
  }, [dragging, height]);

  if (!logs || logs.length === 0) return null;

  const onHandleKey = (event) => {
    if (event.key === 'ArrowUp') setHeight((current) => clamp(current + KEY_STEP));
    else if (event.key === 'ArrowDown') setHeight((current) => clamp(current - KEY_STEP));
    else if (event.key === 'Home') setHeight(DEFAULT_HEIGHT);
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={panelRef}
      style={{ height, maxHeight: `calc(100% - ${PDF_KEPT_VISIBLE}px)`, minHeight: MIN_HEIGHT }}
      className="flex flex-col flex-shrink-0 bg-panel"
    >
      {/* While dragging, an overlay keeps the mouse on this document: the
          PDF above would otherwise take the events and leave the edge stuck. */}
      {dragging && <div className="fixed inset-0 z-50" style={{ cursor: 'row-resize' }} />}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the compilation log"
        aria-valuenow={height}
        aria-valuemin={MIN_HEIGHT}
        tabIndex={0}
        className={`split-handle split-handle-row ${dragging ? 'dragging' : ''}`}
        onMouseDown={(event) => { event.preventDefault(); setDragging(true); }}
        onTouchStart={() => setDragging(true)}
        onDoubleClick={() => setHeight(DEFAULT_HEIGHT)}
        onKeyDown={onHandleKey}
        title="Drag to resize · double-click to reset"
      />
      <div className="flex-1 min-h-0 overflow-y-auto font-mono text-xs px-4 py-2">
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
    </div>
  );
}
