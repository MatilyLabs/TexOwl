import React from 'react';

/**
 * TexOwl file-type icons, "Solid color" set.
 *
 * Each file is a solid page in its type color with the glyph cut out of it.
 * Colors come from the --ft-* tokens in src/index.css, which match the
 * Dusk Contrast code colors (a .bib file is the orange of citation keys).
 * The cut-out uses --file-icon-knock, which index.css swaps to the accent
 * when the icon sits on the solid selected row.
 */

const PAGE = 'M4 1.75h5.25l3.25 3.25v9.25H4z';
const FOLD = 'M9.25 1.75V5h3.25z';
const FOLDER = 'M1.75 3.75a1 1 0 0 1 1-1h3.3l1.5 1.6h5.7a1 1 0 0 1 1 1v6.9a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z';
const FOLDER_BACK = 'M1.75 12.6V3.75a1 1 0 0 1 1-1h3.3l1.5 1.6h4.7a1 1 0 0 1 1 1v1.2V6.9H3.5z';
const FOLDER_FRONT = 'M1.75 12.6l1.7-4.6a1 1 0 0 1 .94-.65h9.3a.6.6 0 0 1 .56.8l-1.5 4.45z';

const KNOCK = 'var(--file-icon-knock)';
const line = (d) => (
  <path d={d} fill="none" stroke={KNOCK} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
);

// Glyphs cut out of the page, drawn in the knock-out color.
const GLYPHS = {
  tex: (
    <>
      {line('M7.1 6.8c-.7 0-.8.4-.8.9v.8c0 .4-.25.7-.7.7.45 0 .7.3.7.7v.8c0 .5.1.9.8.9')}
      {line('M9.4 6.8c.7 0 .8.4.8.9v.8c0 .4.25.7.7.7-.45 0-.7.3-.7.7v.8c0 .5-.1.9-.8.9')}
    </>
  ),
  bib: line('M6.5 7.2h3.6v5.2l-1.8-1.25-1.8 1.25z'),
  pdf: line('M6 8.2h4.5M6 10.2h4.5M6 12.2h2.6'),
  img: (
    <>
      {line('M5.6 12.6l1.9-2.4 1.4 1.5 1-1.1 1.6 2')}
      <circle cx="7" cy="7.9" r=".85" fill={KNOCK} />
    </>
  ),
  md: line('M5.6 12.4V8.4l1.4 1.9 1.4-1.9v4M10.6 8.4v4M9.6 11.4l1 1 1-1'),
  sty: (
    <>
      {line('M5.8 8.5h5M5.8 11.4h5')}
      <circle cx="7.2" cy="8.5" r=".95" fill={KNOCK} />
      <circle cx="9.5" cy="11.4" r=".95" fill={KNOCK} />
    </>
  ),
  gen: line('M6 8.4h4.5M6 10.4h4.5M6 12.4h3'),
};

const TYPE_BY_EXT = {
  tex: 'tex', ltx: 'tex', latex: 'tex',
  bib: 'bib', bst: 'sty', bbx: 'sty', cbx: 'sty',
  pdf: 'pdf',
  png: 'img', jpg: 'img', jpeg: 'img', gif: 'img', webp: 'img', svg: 'img', eps: 'img', bmp: 'img', tif: 'img', tiff: 'img',
  md: 'md', markdown: 'md',
  sty: 'sty', cls: 'sty', clo: 'sty', def: 'sty', cfg: 'sty',
};

export function fileTypeOf(name = '') {
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  return TYPE_BY_EXT[ext] || 'gen';
}

export default function FileIcon({ name, folder = false, open = false, isMain = false, size = 16, className = '' }) {
  if (folder) {
    return (
      <svg
        viewBox="0 0 16 16" width={size} height={size} aria-hidden="true"
        className={`file-icon flex-shrink-0 ${className}`}
        style={{ color: 'rgb(var(--ft-folder))' }}
      >
        {open ? (
          <>
            <path d={FOLDER_BACK} fill="currentColor" fillOpacity=".55" />
            <path d={FOLDER_FRONT} fill="currentColor" />
          </>
        ) : (
          <path d={FOLDER} fill="currentColor" />
        )}
      </svg>
    );
  }

  const type = fileTypeOf(name);
  const colorToken = isMain ? 'main' : type;
  return (
    <svg
      viewBox="0 0 16 16" width={size} height={size} aria-hidden="true"
      className={`file-icon flex-shrink-0 ${className}`}
      style={{ color: `rgb(var(--ft-${colorToken}))` }}
    >
      <path d={PAGE} fill="currentColor" />
      <path d={FOLD} fill={KNOCK} fillOpacity=".35" />
      {GLYPHS[type]}
    </svg>
  );
}
