import React, { useEffect, useRef, useState } from 'react';
import { Check, Link2, Share2, X } from 'lucide-react';
import ContextMenu from '../Common/ContextMenu.jsx';
import { openExternal } from '../../services/desktop.js';
import {
  SHARE_URL, hideShareBanner, noteShared, shareTargets, shouldAskToShare,
} from './shareState.js';

const store = typeof localStorage === 'undefined' ? null : localStorage;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

/**
 * A thin line on the dashboard asking people to tell a friend about TexOwl.
 * Shown only after a few good compiles; closing it hides it for 60 days,
 * and once they have shared it does not come back.
 */
export default function ShareBanner() {
  const [visible, setVisible] = useState(() => shouldAskToShare(store));
  const [menu, setMenu] = useState(null);
  const [state, setState] = useState('ask'); // ask | copied | thanks
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!visible) return null;

  const finish = (next) => {
    noteShared(store);
    setState(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setVisible(false), 2500);
  };

  const copyLink = async () => {
    await copyText(SHARE_URL);
    finish('copied');
  };

  const openMenu = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 4 });
  };

  const items = shareTargets().map((target) => ({
    label: target.label,
    onClick: () => { openExternal(target.href); finish('thanks'); },
  }));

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
          <button onClick={close} title="Hide for now" aria-label="Hide" className="rounded-md p-1 text-muted hover:bg-sel hover:text-ink">
            <X size={14} />
          </button>
        </div>
      )}
      {menu && <ContextMenu items={items} pos={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
