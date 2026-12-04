import React, { useEffect, useRef } from 'react';

/**
 * Positioned context menu (Overleaf-style).
 * items: [{ label, icon?, shortcut?, onClick, danger?, disabled? } | { divider: true }]
 * pos:   { x, y } in viewport coordinates
 */
export default function ContextMenu({ items, pos, onClose }) {
  const ref = useRef(null);

  // Keep the menu inside the viewport
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth) el.style.left = `${Math.max(4, pos.x - r.width)}px`;
    if (r.bottom > window.innerHeight) el.style.top = `${Math.max(4, pos.y - r.height)}px`;
  }, [pos]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      {/* click-away layer (also swallows the browser context menu) */}
      <div
        className="fixed inset-0 z-[90]"
        onClick={onClose}
        onContextMenu={(e) => { e.preventDefault(); onClose(); }}
      />
      <div
        ref={ref}
        role="menu"
        className="fixed z-[91] min-w-[220px] overflow-hidden rounded-xl border border-line bg-panel/95 py-1.5 shadow-2xl backdrop-blur-xl"
        style={{ left: pos.x, top: pos.y }}
      >
        {items.map((item, i) =>
          item.divider ? (
            <div key={i} className="h-px bg-line my-1 mx-2" />
          ) : (
            <button
              key={i}
              role="menuitem"
              disabled={item.disabled}
              onClick={() => { onClose(); item.onClick?.(); }}
              className={`w-full flex items-center gap-2.5 px-3.5 py-1.5 text-[13px] text-left font-medium transition-colors
                ${item.disabled
                  ? 'text-muted/40 cursor-not-allowed'
                  : item.danger
                    ? 'text-danger hover:bg-danger/10'
                    : 'text-ink hover:bg-sel'}`}
            >
              {item.icon && <span className={item.danger ? 'text-danger' : 'text-muted'}>{item.icon}</span>}
              <span className="flex-1">{item.label}</span>
              {item.shortcut && <span className="ml-5 text-[11px] font-normal text-muted/75">{item.shortcut}</span>}
            </button>
          ),
        )}
      </div>
    </>
  );
}
