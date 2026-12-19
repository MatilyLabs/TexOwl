import React, { useEffect, useRef, useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import useShare from './useShare.jsx';

/** A small card that always sits at the bottom of the sidebar. */
export default function SidebarShareCard() {
  const [done, setDone] = useState(null); // null | copied | shared
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const { openMenu, menuNode } = useShare((next) => {
    setDone(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(null), 2500);
  }, { withCopyInMenu: true });

  return (
    <div className="share-banner relative mx-4 mb-4 mt-2 flex-shrink-0 overflow-clip rounded-xl border border-line bg-well/60 p-3 text-xs">
      <p className="font-bold text-ink">Like TexOwl?</p>
      <p className="mt-0.5 text-muted">Tell a friend. It is free and works offline.</p>
      {done ? (
        <p className="mt-2 flex items-center gap-1 font-semibold text-ink" role="status">
          <Check size={13} className="text-accent" /> {done === 'copied' ? 'Link copied' : 'Thank you'}
        </p>
      ) : (
        <button onClick={openMenu} aria-haspopup="menu" className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 font-semibold text-ink hover:bg-sel">
          <Share2 size={13} /> Share TexOwl
        </button>
      )}
      {menuNode}
    </div>
  );
}
