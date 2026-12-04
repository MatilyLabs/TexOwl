import React, { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'texowl-split-ratio';
const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;

/**
 * Draggable two-pane splitter. Ratio persists in localStorage.
 * Uses transform-free absolute layout so CodeMirror and PDF canvases
 * never reflow mid-drag — only the flex-basis changes.
 */
export default function SplitPane({ leftPanel, rightPanel, mode = 'split' }) {
  const [ratio, setRatio] = useState(() => {
    try {
      const saved = parseFloat(localStorage.getItem(STORAGE_KEY));
      if (saved >= MIN_RATIO && saved <= MAX_RATIO) return saved;
    } catch { /* private mode etc. */ }
    return 0.5;
  });
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef(null);

  const onPointerDown = useCallback((e) => {
    e.preventDefault();
    setDragging(true);
  }, []);

  useEffect(() => {
    if (!dragging) return;

    const onMove = (e) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
      const next = Math.min(MAX_RATIO, Math.max(MIN_RATIO, x / rect.width));
      setRatio(next);
    };
    const onUp = () => setDragging(false);

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove);
    window.addEventListener('touchend', onUp);
    // While dragging, kill iframe/canvas pointer stealing + text selection
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [dragging]);

  // Persist (throttled to drag end)
  useEffect(() => {
    if (dragging) return;
    try { localStorage.setItem(STORAGE_KEY, String(ratio)); } catch { /* ignore */ }
  }, [dragging, ratio]);

  return (
    <div ref={containerRef} className="w-full h-full flex bg-surface overflow-hidden">
      {mode !== 'pdf' && (
      <div
        style={mode === 'split' ? { flexBasis: `${ratio * 100}%` } : undefined}
        className={`min-w-0 h-full overflow-hidden relative ${mode === 'source' ? 'w-full flex-1' : 'flex-shrink-0 flex-grow-0'}`}
      >
        <div className="absolute inset-0">{leftPanel}</div>
      </div>
      )}
      {/* While dragging, a transparent overlay keeps mousemove/mouseup on
          OUR document — an iframe under the cursor would swallow them and
          leave the divider stuck mid-drag. */}
      {mode === 'split' && dragging && (
        <div className="fixed inset-0 z-50" style={{ cursor: 'col-resize' }} />
      )}
      {mode === 'split' && (
      <div
        role="separator"
        aria-orientation="vertical"
        className={`split-handle ${dragging ? 'dragging' : ''}`}
        onMouseDown={onPointerDown}
        onTouchStart={onPointerDown}
        onDoubleClick={() => setRatio(0.5)}
        title="Drag to resize · double-click to reset"
      />
      )}
      {mode !== 'source' && (
      <div className="flex-1 min-w-0 h-full overflow-hidden relative">
        <div className="absolute inset-0">{rightPanel}</div>
      </div>
      )}
    </div>
  );
}
