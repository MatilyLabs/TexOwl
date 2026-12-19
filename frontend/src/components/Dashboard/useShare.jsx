import React, { useState } from 'react';
import { Link2 } from 'lucide-react';
import ContextMenu from '../Common/ContextMenu.jsx';
import { openExternal } from '../../services/desktop.js';
import { SHARE_URL, noteShared, shareTargets } from './shareState.js';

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
 * Copy link and the share menu, for the dashboard banner and the sidebar
 * card. onDone('copied' | 'shared') runs after either.
 */
export default function useShare(onDone, { withCopyInMenu = false } = {}) {
  const [menu, setMenu] = useState(null);

  const copyLink = async () => {
    await copyText(SHARE_URL);
    onDone?.('copied');
    noteShared(store);
  };

  const openMenu = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 4 });
  };

  const items = [
    ...(withCopyInMenu ? [{ label: 'Copy link', icon: <Link2 size={14} />, onClick: copyLink }, { divider: true }] : []),
    ...shareTargets().map((target) => ({
      label: target.label,
      onClick: () => { openExternal(target.href); onDone?.('shared'); noteShared(store); },
    })),
  ];

  const menuNode = menu ? <ContextMenu items={items} pos={menu} onClose={() => setMenu(null)} /> : null;
  return { copyLink, openMenu, menuNode };
}
