// When the dashboard asks people to share TexOwl. Only after it has proved
// useful (a few good compiles), never again after they shared, and not for
// a while after they closed it.

export const GOOD_COMPILES = 'texowl-good-compiles';
export const SHARE_HIDDEN_UNTIL = 'texowl-share-hidden-until';
export const SHARED = 'texowl-shared';
export const SHARE_LAST_SHOWN = 'texowl-share-last-shown';

export const COMPILES_BEFORE_ASKING = 5;
export const HIDE_FOR_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const SHARE_URL = 'https://texowl.com/?ref=app';
export const SHARE_TEXT = 'I write my LaTeX papers with TexOwl, a free LaTeX editor that works offline.';

const read = (store, key) => { try { return store?.getItem(key) ?? null; } catch { return null; } };
const write = (store, key, value) => { try { store?.setItem(key, value); } catch { /* storage full or blocked */ } };

export function shouldAskToShare(store, now = Date.now()) {
  if (read(store, SHARED) === '1') return false;
  const compiles = Number(read(store, GOOD_COMPILES)) || 0;
  if (compiles < COMPILES_BEFORE_ASKING) return false;
  const hiddenUntil = Number(read(store, SHARE_HIDDEN_UNTIL)) || 0;
  if (now < hiddenUntil) return false;
  // Once a day: only on the first dashboard visit of the day.
  return read(store, SHARE_LAST_SHOWN) !== localDay(now);
}

/** The banner was shown today; it waits until tomorrow. */
export function noteBannerShown(store, now = Date.now()) {
  write(store, SHARE_LAST_SHOWN, localDay(now));
}

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function noteGoodCompile(store) {
  const compiles = Number(read(store, GOOD_COMPILES)) || 0;
  write(store, GOOD_COMPILES, String(compiles + 1));
}

export function hideShareBanner(store, now = Date.now()) {
  write(store, SHARE_HIDDEN_UNTIL, String(now + HIDE_FOR_MS));
}

export const SHARED_EVENT = 'texowl-shared';

export function noteShared(store) {
  write(store, SHARED, '1');
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SHARED_EVENT));
}

/** Where each share option goes; every one opens in the user's browser or mail app. */
export function shareTargets(url = SHARE_URL, text = SHARE_TEXT) {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return [
    { key: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}` },
    { key: 'linkedin', label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { key: 'x', label: 'X', href: `https://x.com/intent/post?text=${t}&url=${u}` },
    { key: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { key: 'email', label: 'Email', href: `mailto:?subject=${encodeURIComponent('A free LaTeX editor that works offline')}&body=${encodeURIComponent(`${text}\n\n${url}`)}` },
  ];
}
