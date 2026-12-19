import React, {
  useEffect, useRef, useState, useCallback,
  forwardRef, useImperativeHandle, useMemo,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
// Bundle the worker locally — a local-first app must work offline (no CDN)
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ZoomIn, ZoomOut, MoveHorizontal, Download, Copy, Code2 } from 'lucide-react';
import ContextMenu from '../Common/ContextMenu.jsx';

import { destinationHeight, linkAreas } from './pdfLinks.js';
import { findInTextRuns, wordAt } from '../Editor/syncTextMatch.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MIN_SCALE = 0.1;
const MAX_SCALE = 3;
const VISIBLE_MARGIN = '600px'; // pre-render pages this close to the viewport
// Upper bound for one page's canvas backing store. Browsers refuse or
// silently blank canvases past roughly this many pixels (16.7 MP on iOS),
// so very large pages at high zoom render slightly softer instead of blank.
const MAX_CANVAS_PIXELS = 16_777_216;

/**
 * The display's device pixel ratio, kept current. It changes when the
 * window moves to another monitor or the user zooms the browser, so
 * pages must re-render to stay sharp.
 */
function useDevicePixelRatio() {
  const read = () => (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const [dpr, setDpr] = useState(read);
  useEffect(() => {
    let query;
    const onChange = () => {
      setDpr(read());
      listen();
    };
    // A resolution query only fires once, when the ratio leaves its value,
    // so re-subscribe with the new ratio after every change.
    const listen = () => {
      query?.removeEventListener('change', onChange);
      query = window.matchMedia(`(resolution: ${read()}dppx)`);
      query.addEventListener('change', onChange);
    };
    listen();
    return () => query?.removeEventListener('change', onChange);
  }, []);
  return dpr;
}

/**
 * One PDF page. Canvas + text layer render ONLY while `visible`;
 * otherwise the wrapper keeps its exact size as a placeholder, so a
 * 200-page thesis costs 200 empty divs, not 200 canvases.
 */
// A page that is shown turned (a landscape page): how, for the SyncTeX
// requests. The server then gives and takes positions as they are on
// screen. Null for a page shown as it is.
function turnedPage(page) {
  const rotation = (((page?.rotate || 0) % 360) + 360) % 360;
  if (!rotation) return null;
  const [x0, y0, x1, y1] = page.view;
  return { rotation, pw: x1 - x0, ph: y1 - y0 };
}

// ---- the words under a double-click (for the jump to the source) ----

// The text node and character offset in `layer` at the point: the word the
// double-click selected, else the caret position there, else (under a link
// area) the share of the width of the text span below.
function caretInLayer(layer, clientX, clientY) {
  const isText = (node) => node?.nodeType === Node.TEXT_NODE && layer.contains(node);
  const selection = window.getSelection?.();
  if (selection?.rangeCount) {
    const range = selection.getRangeAt(0);
    const box = range.getBoundingClientRect();
    const atPoint = clientX >= box.left - 4 && clientX <= box.right + 4
      && clientY >= box.top - 4 && clientY <= box.bottom + 4;
    if (atPoint && isText(range.startContainer)) {
      const offset = range.startContainer === range.endContainer
        ? Math.floor((range.startOffset + range.endOffset) / 2)
        : range.startOffset;
      return { node: range.startContainer, offset };
    }
  }
  if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(clientX, clientY);
    if (isText(range?.startContainer)) return { node: range.startContainer, offset: range.startOffset };
  } else if (document.caretPositionFromPoint) {
    const position = document.caretPositionFromPoint(clientX, clientY);
    if (isText(position?.offsetNode)) return { node: position.offsetNode, offset: position.offset };
  }
  const span = document.elementsFromPoint(clientX, clientY)
    .find((el) => el.tagName === 'SPAN' && layer.contains(el) && isText(el.firstChild));
  if (!span) return null;
  const rect = span.getBoundingClientRect();
  const share = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
  return { node: span.firstChild, offset: Math.round(share * span.firstChild.length) };
}

/**
 * The word double-clicked in a page's text layer, with a few words on each
 * side from the same line of the page (see wordAt), or null.
 */
function clickedText(layer, clientX, clientY) {
  if (!layer) return null;
  const caret = caretInLayer(layer, clientX, clientY);
  if (!caret) return null;
  // pdf.js ends each line of the page with a <br>.
  let line = '';
  let index = -1;
  const { SHOW_TEXT, SHOW_ELEMENT } = window.NodeFilter;
  const walker = document.createTreeWalker(layer, SHOW_TEXT | SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.tagName !== 'BR') continue;
      if (index !== -1) break;
      line = '';
      continue;
    }
    if (node === caret.node) index = line.length + caret.offset;
    line += node.data;
  }
  return index === -1 ? null : wordAt(line, index);
}

// ---- the words at the editor's cursor, found on the page ----

/**
 * Where on the page the words at the cursor are (see wordsAround), looked
 * for on the lines of the page SyncTeX gives for the source line. SyncTeX
 * names a whole line of the page, or a point in one of several lines; the
 * word itself is a much smaller target.
 * @returns {{page, x, y, width, size}|null} in PDF points from the top left,
 *          y on the baseline; null for a page shown turned or no match.
 */
async function wordPlace(pages, result, words) {
  if (!words?.word) return null;
  const records = (result.records?.length ? result.records : [result])
    .filter((record) => Number.isFinite(record.y));
  const runs = [];
  for (const pageNumber of new Set(records.map((record) => record.page))) {
    const page = pages[pageNumber - 1];
    if (!page || turnedPage(page)) continue;
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    // SyncTeX's y is on the baseline of the line it names.
    const baselines = records.filter((record) => record.page === pageNumber).map((record) => record.y);
    const onPage = [];
    for (const item of items) {
      if (!item.str) continue;
      const [, b, c, d, left, baseline] = pdfjsLib.Util.transform(viewport.transform, item.transform);
      if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01) continue; // not upright text
      if (!baselines.some((y) => Math.abs(y - baseline) <= 3)) continue;
      onPage.push({ str: item.str, page: pageNumber, left, baseline, width: item.width, size: Math.abs(d) });
    }
    onPage.sort((a, b) => (Math.abs(a.baseline - b.baseline) > 1 ? a.baseline - b.baseline : a.left - b.left));
    runs.push(...onPage);
  }
  runs.forEach((run, index) => {
    const previous = runs[index - 1];
    run.newLine = !previous || previous.page !== run.page || Math.abs(previous.baseline - run.baseline) > 1;
  });
  // Of several places, the one nearest SyncTeX's own answer.
  const distance = (index) => Math.abs(runs[index].page - result.page) * 10000
    + Math.abs(runs[index].baseline - result.y);
  const hit = findInTextRuns(runs, words, distance);
  if (!hit) return null;
  const run = runs[hit.run];
  const length = run.str.length || 1;
  const x = run.left + (run.width * hit.from) / length;
  return {
    page: run.page,
    x,
    y: run.baseline,
    width: (run.width * (hit.to - hit.from)) / length,
    size: run.size,
  };
}

// The mark of a jump from the source: a thin frame around the word, or a
// short caret where only a point is known. It fades out by itself.
const MARK_MS = 7000;
function SyncMarker({ mark, scale }) {
  const ref = useRef(null);
  useEffect(() => {
    const animation = ref.current?.animate?.(
      [{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }],
      { duration: MARK_MS, easing: 'ease-out', fill: 'forwards' },
    );
    return () => animation?.cancel();
  }, []);
  const size = (mark.size || 10) * scale;
  const top = mark.y * scale - size * 0.8;
  const style = mark.width > 0
    ? {
      left: mark.x * scale - 2,
      top: top - 2,
      width: mark.width * scale + 4,
      height: size + 4,
      background: 'rgb(var(--accent) / 0.14)',
      boxShadow: '0 0 0 1.5px rgb(var(--accent) / 0.85)',
      borderRadius: 3,
    }
    : {
      left: mark.x * scale - 1.5,
      top,
      width: 3,
      height: size,
      background: 'rgb(var(--accent))',
      borderRadius: 2,
    };
  return <div ref={ref} className="absolute pointer-events-none" style={style} />;
}

function PdfPage({ page, scale, dpr = 1, visible, highlight, onDoubleClickAt, onContextMenuAt, onLink }) {
  const canvasRef = useRef(null);
  // Links on this page (table of contents, \ref, \cite, web addresses).
  const [links, setLinks] = useState([]);
  useEffect(() => {
    if (!visible) { setLinks([]); return undefined; }
    let current = true;
    page.getAnnotations({ intent: 'display' })
      .then((annotations) => { if (current) setLinks(linkAreas(annotations)); })
      .catch(() => { /* a page without readable annotations has no links */ });
    return () => { current = false; };
  }, [page, visible]);
  const textLayerRef = useRef(null);
  const renderTaskRef = useRef(null);
  const [painted, setPainted] = useState(false);

  const viewport = useMemo(() => page.getViewport({ scale }), [page, scale]);

  useEffect(() => {
    if (!visible) { setPainted(false); return; }
    if (!canvasRef.current || !textLayerRef.current) return;

    if (renderTaskRef.current) renderTaskRef.current.cancel();

    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    // Draw at the display's real pixel density, then pin the CSS size to the
    // viewport so layout, text layer and SyncTeX coordinates are unchanged.
    const cap = Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height));
    const outputScale = Math.max(1, Math.min(dpr, cap));
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const renderTask = page.render({
      canvasContext: context,
      viewport,
      transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
    });
    renderTaskRef.current = renderTask;

    renderTask.promise
      .then(async () => {
        // A zoom/visibility change may have started a newer render while
        // we awaited — writing into the container now would corrupt it.
        if (renderTaskRef.current !== renderTask) return;
        setPainted(true);
        const container = textLayerRef.current;
        if (!container) return;
        container.innerHTML = '';
        container.style.width = `${viewport.width}px`;
        container.style.height = `${viewport.height}px`;
        // scale factor var used internally by pdf.js text layer CSS
        container.style.setProperty('--scale-factor', String(scale));
        try {
          const textContent = await page.getTextContent();
          if (renderTaskRef.current !== renderTask) return;
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container,
            viewport,
          });
          await textLayer.render();
        } catch (textErr) {
          console.error(`[PdfPage] Text layer error on page ${page.pageNumber}:`, textErr);
        }
      })
      .catch((e) => {
        if (e?.name !== 'RenderingCancelledException') {
          console.error(`[PdfPage] Render error on page ${page.pageNumber}:`, e);
        }
      });

    return () => { renderTaskRef.current?.cancel(); };
  }, [page, viewport, visible, scale, dpr]);

  const handleDoubleClick = (e) => {
    if (!onDoubleClickAt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    // Convert CSS px → PDF points (top-left origin, matching synctex)
    const x = (e.clientX - rect.left) / scale;
    const y = (e.clientY - rect.top) / scale;
    const clicked = clickedText(textLayerRef.current, e.clientX, e.clientY);
    onDoubleClickAt({ page: page.pageNumber, x, y, ...turnedPage(page) }, clicked);
  };

  // Our own menu instead of the browser's (Copy link to highlight, Print and
  // More tools do not make sense for a compiled preview).
  const handleContextMenu = (e) => {
    if (!onContextMenuAt) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / scale;
    const y = (e.clientY - rect.top) / scale;
    onContextMenuAt({
      pos: { page: page.pageNumber, x, y, ...turnedPage(page) },
      clicked: clickedText(textLayerRef.current, e.clientX, e.clientY),
      selection: window.getSelection()?.toString().trim() || '',
      clientX: e.clientX,
      clientY: e.clientY,
    });
  };

  return (
    <div
      className="relative mx-auto mb-6 shadow-xl bg-white"
      style={{ width: viewport.width, height: viewport.height, lineHeight: 0 }}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      data-page={page.pageNumber}
    >
      {visible && <canvas ref={canvasRef} className="block" />}
      {visible && (
        <div
          ref={textLayerRef}
          className="pdf-text-layer absolute top-0 left-0 overflow-hidden"
          style={{ pointerEvents: 'all', lineHeight: 1 }}
        />
      )}
      {/* Link areas sit above the text, like in any PDF viewer. */}
      {visible && links.map((link, index) => {
        const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(link.rect);
        return (
          <a
            key={index}
            href={link.url || '#'}
            title={link.url || undefined}
            className="pdf-link absolute"
            style={{
              left: Math.min(x1, x2),
              top: Math.min(y1, y2),
              width: Math.abs(x2 - x1),
              height: Math.abs(y2 - y1),
            }}
            onClick={(event) => {
              event.preventDefault();
              // The second click of a double-click belongs to "go to source".
              if (event.detail <= 1) onLink?.(link);
            }}
          />
        );
      })}
      {(!visible || !painted) && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] font-mono text-black/20 select-none">
          {page.pageNumber}
        </div>
      )}
      {/* Where a jump from the source landed */}
      {highlight && <SyncMarker key={highlight.id} mark={highlight} scale={scale} />}
    </div>
  );
}

/**
 * Virtualized PDF viewer.
 * - Binary ArrayBuffer fetch; previous document stays on screen while a
 *   new one loads (no flash on recompile).
 * - Pages virtualize via IntersectionObserver.
 * - Zoom controls + fit-width; double-click reports PDF-point coords for
 *   SyncTeX inverse search; jumpTo() scrolls + flashes for forward search.
 */
const PdfViewer = forwardRef(function PdfViewer(
  { pdfUrl, compiling, onSyncEdit, onDownload },
  ref,
) {
  const [pages, setPages] = useState([]);
  const [everLoaded, setEverLoaded] = useState(false);
  const [scale, setScale] = useState(1);
  const dpr = useDevicePixelRatio();
  const [fitMode, setFitMode] = useState('width');
  const [visibleSet, setVisibleSet] = useState(() => new Set([1, 2]));
  const [currentPage, setCurrentPage] = useState(1);
  const [highlight, setHighlight] = useState(null); // {id, page, x, y, width, size}

  const docRef = useRef(null);
  const requestSeq = useRef(0);
  const scrollerRef = useRef(null);
  const observerRef = useRef(null);
  const highlightTimer = useRef(null);
  const jumpSeq = useRef(0);
  const linkTimer = useRef(null);

  // ---- document loading ----
  useEffect(() => {
    if (!pdfUrl) return;
    const seq = ++requestSeq.current;
    let cancelled = false;

    (async () => {
      try {
        // A new project has no PDF yet; the empty-state UI already explains
        // that, so the server answers 204 instead of an error for this fetch.
        const resp = await fetch(`${pdfUrl}${pdfUrl.includes('?') ? '&' : '?'}optional=1`);
        if (resp.status === 204 || resp.status === 404) return;
        if (!resp.ok) throw new Error(`PDF fetch failed: ${resp.status}`);
        const data = await resp.arrayBuffer();
        if (cancelled || seq !== requestSeq.current) return;

        const pdf = await pdfjsLib.getDocument({ data }).promise;
        if (cancelled || seq !== requestSeq.current) { pdf.destroy(); return; }

        const loadedPages = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          loadedPages.push(await pdf.getPage(i));
        }
        if (cancelled || seq !== requestSeq.current) { pdf.destroy(); return; }

        const oldDoc = docRef.current;
        docRef.current = pdf;
        setPages(loadedPages);
        setEverLoaded(true);
        if (oldDoc) oldDoc.destroy();
      } catch (err) {
        if (!cancelled) console.error('[PdfViewer] Load error:', err);
      }
    })();

    return () => { cancelled = true; };
  }, [pdfUrl]);

  useEffect(() => () => { docRef.current?.destroy(); }, []);

  // ---- virtualization: observe page wrappers ----
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || pages.length === 0) return;

    observerRef.current?.disconnect();
    const observer = new IntersectionObserver((entries) => {
      setVisibleSet((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const entry of entries) {
          const n = parseInt(entry.target.dataset.page, 10);
          if (entry.isIntersecting && !next.has(n)) { next.add(n); changed = true; }
          if (!entry.isIntersecting && next.has(n)) { next.delete(n); changed = true; }
        }
        return changed ? next : prev;
      });
    }, { root: scroller, rootMargin: VISIBLE_MARGIN });

    scroller.querySelectorAll('[data-page]').forEach((el) => observer.observe(el));
    observerRef.current = observer;
    return () => observer.disconnect();
  }, [pages, scale]);

  // Current-page indicator tracks scroll position
  const handleScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const mid = scroller.scrollTop + scroller.clientHeight / 3;
    for (const pageEl of scroller.querySelectorAll('[data-page]')) {
      if (pageEl.offsetTop + pageEl.offsetHeight > mid) {
        setCurrentPage(parseInt(pageEl.dataset.page, 10));
        break;
      }
    }
  }, []);

  // ---- zoom ----
  const applyFitWidth = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || pages.length === 0) return;
    const base = pages[0].getViewport({ scale: 1 });
    // Match the actual horizontal page padding (px-4 on both sides).
    // Large-format pages can legitimately need a scale far below 50%.
    const target = (scroller.clientWidth - 32) / base.width;
    // Floor rather than round so a very wide page never exceeds the pane by
    // a few pixels due to scale quantization.
    const safeTarget = Math.floor(target * 1000) / 1000;
    setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, safeTarget)));
  }, [pages]);

  const zoomBy = (delta) => {
    setFitMode(null);
    setScale((s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round((s + delta) * 10) / 10)));
  };

  const fitWidth = () => {
    setFitMode('width');
    applyFitWidth();
  };

  // Fit on first load and keep the page fitted while the split divider or
  // browser viewport changes. Manual zoom exits fit mode until it is chosen
  // again, matching the behavior users expect from Overleaf-style viewers.
  useEffect(() => {
    if (fitMode !== 'width' || pages.length === 0) return undefined;
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;

    applyFitWidth();
    const observer = new ResizeObserver(applyFitWidth);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [applyFitWidth, fitMode, pages.length]);

  // ---- forward search (source → PDF) ----
  useImperativeHandle(ref, () => ({
    /**
     * Show where a source line is: `result` is the SyncTeX answer (see the
     * /synctex/view route), `words` the words at the cursor (wordsAround).
     * The word is marked when it is found on the lines SyncTeX names, else
     * the point SyncTeX gives. Scrolls only when the mark is not in view.
     */
    async jumpTo(result, words) {
      const seq = ++jumpSeq.current;
      let mark = null;
      try {
        mark = await wordPlace(pages, result, words);
      } catch (error) {
        console.error('[PdfViewer] Text lookup failed:', error);
      }
      if (seq !== jumpSeq.current) return;
      if (!mark) {
        const x = Number.isFinite(result.x) ? result.x : result.h;
        const y = Number.isFinite(result.y) ? result.y : result.v;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        mark = { page: result.page, x, y, width: 0, size: 10 };
      }
      const scroller = scrollerRef.current;
      const el = scroller?.querySelector(`[data-page="${mark.page}"]`);
      if (!el) return;
      const size = (mark.size || 10) * scale;
      const top = el.offsetTop + mark.y * scale - size;
      const bottom = el.offsetTop + mark.y * scale + size * 0.3;
      const left = el.offsetLeft + mark.x * scale;
      const right = left + (mark.width || 0) * scale;
      const margin = 40;
      const fitsDown = top >= scroller.scrollTop + margin
        && bottom <= scroller.scrollTop + scroller.clientHeight - margin;
      const fitsAcross = left >= scroller.scrollLeft && right <= scroller.scrollLeft + scroller.clientWidth;
      if (!fitsDown || !fitsAcross) {
        scroller.scrollTo({
          top: fitsDown ? scroller.scrollTop : Math.max(0, (top + bottom - scroller.clientHeight) / 2),
          left: fitsAcross ? scroller.scrollLeft : Math.max(0, (left + right - scroller.clientWidth) / 2),
          behavior: 'smooth',
        });
      }
      setHighlight({ ...mark, id: seq });
      clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setHighlight(null), MARK_MS + 100);
    },
    /** How page `number` is shown when it is shown turned, else null. */
    turnedPage: (number) => turnedPage(pages[number - 1]),
  }), [scale, pages]);

  useEffect(() => () => clearTimeout(highlightTimer.current), []);
  useEffect(() => () => clearTimeout(linkTimer.current), []);

  // ---- links in the PDF ----
  const followLink = async (link) => {
    if (link.url) {
      window.open(link.url, '_blank', 'noopener,noreferrer');
      return;
    }
    const pdf = docRef.current;
    const scroller = scrollerRef.current;
    if (!pdf || !scroller) return;
    try {
      // A named destination ("section.2") is looked up in the document.
      const destination = typeof link.dest === 'string' ? await pdf.getDestination(link.dest) : link.dest;
      if (!Array.isArray(destination)) return;
      const pageIndex = Number.isInteger(destination[0]) ? destination[0] : await pdf.getPageIndex(destination[0]);
      const page = pages[pageIndex];
      const el = scroller.querySelector(`[data-page="${pageIndex + 1}"]`);
      if (!page || !el) return;
      const height = destinationHeight(destination);
      const offset = height == null ? 0 : page.getViewport({ scale }).convertToViewportPoint(0, height)[1];
      scroller.scrollTo({ top: Math.max(0, el.offsetTop + offset - 24), behavior: 'smooth' });
    } catch (error) {
      console.error('[PdfViewer] Link target not found:', error);
    }
  };
  // A click follows the link after a moment, unless it turns out to be the
  // first half of a double-click (which goes to the source instead).
  const handleLink = (link) => {
    clearTimeout(linkTimer.current);
    linkTimer.current = setTimeout(() => followLink(link), 260);
  };

  const handleDoubleClickAt = useCallback((pos, clicked) => {
    // SyncTeX finds the source line from the position; the clicked word
    // then narrows that down to the word in the line.
    onSyncEdit?.(pos, clicked);
  }, [onSyncEdit]);

  const [menu, setMenu] = useState(null);
  const copyText = async (text) => {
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
  };
  const menuItems = menu ? [
    { label: 'Copy', icon: <Copy size={14} />, shortcut: 'Ctrl+C', disabled: !menu.selection, onClick: () => copyText(menu.selection) },
    { label: 'Go to code', icon: <Code2 size={14} />, shortcut: 'Double-click', disabled: !onSyncEdit, onClick: () => handleDoubleClickAt(menu.pos, menu.clicked) },
    { divider: true },
    { label: 'Zoom in', icon: <ZoomIn size={14} />, onClick: () => zoomBy(0.1) },
    { label: 'Zoom out', icon: <ZoomOut size={14} />, onClick: () => zoomBy(-0.1) },
    { label: 'Fit width', icon: <MoveHorizontal size={14} />, onClick: fitWidth },
    ...(onDownload ? [{ divider: true }, { label: 'Download PDF…', icon: <Download size={14} />, onClick: onDownload }] : []),
  ] : [];

  // ---- empty / first-compile states ----
  if (!everLoaded) {
    if (compiling) {
      return (
        <div className="flex flex-col items-center justify-center h-full w-full bg-well text-muted">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent mb-4" />
          <p className="font-semibold text-muted">Compiling Project...</p>
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center h-full w-full bg-well text-muted p-10 text-center">
        <div className="max-w-xs p-8 rounded-2xl border-2 border-dashed border-line">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 mx-auto mb-4 opacity-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
          </svg>
          <p className="text-xl font-bold text-ink mb-2">No PDF Output</p>
          <p className="text-sm">Click the Compile button to generate your document and preview it here.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col bg-well relative">
      {/* Viewer toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 bg-chrome border-b border-line flex-shrink-0 text-muted">
        <div className="flex items-center gap-1">
          <button onClick={() => zoomBy(-0.1)} title="Zoom out" className="p-1.5 hover:text-ink hover:bg-sel rounded transition-colors"><ZoomOut size={14} /></button>
          <span className="text-[11px] font-mono w-11 text-center select-none">{Math.round(scale * 100)}%</span>
          <button onClick={() => zoomBy(0.1)} title="Zoom in" className="p-1.5 hover:text-ink hover:bg-sel rounded transition-colors"><ZoomIn size={14} /></button>
          <button
            onClick={fitWidth}
            title="Fit width (keep fitted while resizing)"
            aria-pressed={fitMode === 'width'}
            className={`p-1.5 rounded transition-colors ${fitMode === 'width' ? 'text-accent bg-sel' : 'hover:text-ink hover:bg-sel'}`}
          >
            <MoveHorizontal size={14} />
          </button>
        </div>
        <span className="text-[11px] font-mono select-none">
          {currentPage} / {pages.length}
        </span>
        <div className="flex items-center gap-1">
          {onDownload && (
            <button onClick={onDownload} title="Download PDF" className="p-1.5 hover:text-ink hover:bg-sel rounded transition-colors"><Download size={14} /></button>
          )}
        </div>
      </div>

      {/* Pages */}
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-auto py-6 px-4 relative"
      >
        {compiling && (
          <div className="sticky top-2 z-10 w-fit mx-auto flex items-center gap-2 bg-chrome/90 text-ink text-xs font-semibold px-3 py-1.5 rounded-full shadow-lg backdrop-blur-sm border border-line">
            <span className="inline-block h-3 w-3 rounded-full border-2 border-ink/30 border-t-ink animate-spin" />
            Compiling…
          </div>
        )}
        <div className="flex flex-col items-center min-w-fit" onDoubleClick={() => clearTimeout(linkTimer.current)}>
          {pages.map((page) => (
            <PdfPage
              key={page.pageNumber}
              page={page}
              scale={scale}
              dpr={dpr}
              visible={visibleSet.has(page.pageNumber)}
              highlight={highlight?.page === page.pageNumber ? highlight : null}
              onDoubleClickAt={handleDoubleClickAt}
              onContextMenuAt={setMenu}
              onLink={handleLink}
            />
          ))}
        </div>
        {menu && (
          <ContextMenu items={menuItems} pos={{ x: menu.clientX, y: menu.clientY }} onClose={() => setMenu(null)} />
        )}
      </div>
    </div>
  );
});

export default PdfViewer;
