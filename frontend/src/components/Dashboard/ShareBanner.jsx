import React, { useEffect, useRef, useState } from 'react';
import { Check, Link2, Share2, X } from 'lucide-react';
import { SHARED_EVENT, hideShareBanner, noteBannerShown, shouldAskToShare } from './shareState.js';
import useShare from './useShare.jsx';

const store = typeof localStorage === 'undefined' ? null : localStorage;

/**
 * A thin line on the dashboard asking people to tell a friend about TexOwl.
 * Shown only after a few good compiles; closing it hides it for 7 days,
 * and once they have shared it does not come back.
 */
export default function ShareBanner() {
  const [visible, setVisible] = useState(() => shouldAskToShare(store));
  // Counted as today's showing; it stays until they leave the dashboard.
  useEffect(() => { if (visible) noteBannerShown(store); }, []);
  const [state, setState] = useState('ask'); // ask | copied | shared
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Shared from the sidebar card: this line has done its job.
  const sharedHere = useRef(false);
  useEffect(() => {
    const gone = () => { if (!sharedHere.current) setVisible(false); };
    window.addEventListener(SHARED_EVENT, gone);
    return () => window.removeEventListener(SHARED_EVENT, gone);
  }, []);

  const { copyLink, openMenu, menuNode } = useShare((next) => {
    sharedHere.current = true;
    setState(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setVisible(false), 2500);
  });

  if (!visible) return null;

  const close = () => { hideShareBanner(store); setVisible(false); };

  return (
    <div className="share-banner relative flex items-center gap-3 overflow-clip rounded-xl border border-line bg-panel px-3.5 py-2 text-sm">
      <span className="share-banner-owl grid h-7 w-7 flex-none place-items-center rounded-lg bg-[#1f2a3a] font-mono text-[11px] font-bold text-white" aria-hidden="true">{'{·}'}</span>
      {state === 'ask' ? (
        <p className="min-w-0 flex-1 text-ink">
          <span className="font-semibold">Know someone writing a thesis or a paper?</span>{' '}
          <span className="text-muted">TexOwl is free and works offline. Share it with a friend.</span>
        </p>
      ) : (
        <p className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-ink" role="status">
          <Check size={15} className="text-accent" />
          {state === 'copied' ? 'Link copied. Thank you for sharing TexOwl.' : 'Thank you for sharing TexOwl.'}
        </p>
      )}
      {state === 'ask' && (
        <div className="flex flex-none items-center gap-1.5">
          <button onClick={copyLink} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-ink hover:bg-accent-hi">
            <Link2 size={13} /> Copy link
          </button>
          <button onClick={openMenu} aria-haspopup="menu" className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-semibold text-ink hover:bg-sel">
            <Share2 size={13} /> Share…
          </button>
          <button onClick={close} title="Hide for a week" aria-label="Hide for a week" className="rounded-md p-1 text-muted hover:bg-sel hover:text-ink">
            <X size={14} />
          </button>
        </div>
      )}
      {menuNode}
    </div>
  );
}
