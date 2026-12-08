import React, {
  useEffect, useRef, useState, useCallback,
  forwardRef, useImperativeHandle, useMemo,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
// Bundle the worker locally — a local-first app must work offline (no CDN)
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ZoomIn, ZoomOut, MoveHorizontal, Download } from 'lucide-react';

import { destinationHeight, linkAreas } from './pdfLinks.js';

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

function PdfPage({ page, scale, dpr = 1, visible, highlight, onDoubleClickAt, onLink }) {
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
    onDoubleClickAt({ page: page.pageNumber, x, y, ...turnedPage(page) });
  };

  return (
    <div
      className="relative mx-auto mb-6 shadow-xl bg-white"
      style={{ width: viewport.width, height: viewport.height, lineHeight: 0 }}
      onDoubleClick={handleDoubleClick}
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
      {/* SyncTeX forward-search flash */}
      {highlight && (
        <div
          className="absolute pointer-events-none rounded-sm animate-pulse"
          style={{
            left: Math.max(0, (highlight.h ?? highlight.x) * scale - 4),
            // SyncTeX's v is the box's baseline (its bottom), so the box
            // starts one box height above it.
            top: Math.max(0, ((highlight.v ?? highlight.y) - (highlight.height || 0)) * scale - 3),
            width: Math.max(24, (highlight.width || 60) * scale + 8),
            height: Math.max(10, (highlight.height || 14) * scale + 6),
            background: 'rgb(var(--accent) / 0.28)',
            outline: '2px solid rgb(var(--accent) / 0.7)',
          }}
        />
      )}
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
  const [highlight, setHighlight] = useState(null); // {page,h,v,width,height}

  const docRef = useRef(null);
  const requestSeq = useRef(0);
  const scrollerRef = useRef(null);
  const observerRef = useRef(null);
  const highlightTimer = useRef(null);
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
    jumpTo({ page, h, v, x, y, width, height }) {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const el = scroller.querySelector(`[data-page="${page}"]`);
      if (!el) return;
      const targetY = el.offsetTop + ((v ?? y ?? 0) * scale) - scroller.clientHeight / 3;
      scroller.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
      setHighlight({ page, h, v, x, y, width, height });
      clearTimeout(highlightTimer.current);
      highlightTimer.current = setTimeout(() => setHighlight(null), 2400);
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

  const handleDoubleClickAt = useCallback((pos) => {
    // Position-based SyncTeX lookup — strictly more reliable than
    // matching selected text against the source.
    onSyncEdit?.(pos);
  }, [onSyncEdit]);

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
              onLink={handleLink}
            />
          ))}
        </div>
      </div>
    </div>
  );
});

export default PdfViewer;
