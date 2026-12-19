#!/usr/bin/env node
/**
 * Builds the icons that LaTeX files get in the file manager once TexOwl is
 * installed: a page with a folded corner, the TexOwl owl on a dark tile and a
 * coloured band naming the type (TEX, BIB, STY, CLS).
 *
 * Each size has its own drawing, fitted to whole pixels: 64 px and larger
 * carry the vector owl and the label, 32 and 48 px a pixel-drawn owl and the
 * label, 20 and 24 px a pixel-drawn owl face and 16 px only its eyes and beak;
 * below 32 px the band colour alone tells the type. The label letters are outlines from
 * scripts/icons/label-glyphs.json, so no font is needed to build.
 *
 * Run from the repository root:
 *
 *   npm install --no-save @resvg/resvg-js
 *   node scripts/icons/build-filetype-icons.mjs [--svg-only] [--preview <dir>]
 *
 * (or point TEXOWL_ICON_TOOLS at a folder where @resvg/resvg-js is installed
 * instead of installing it in the repository).
 *
 * Writes:
 *   branding/filetypes/<type>/<size>.svg               the drawing for each size
 *   src-tauri/icons/filetypes/<type>.ico               Windows, 16-256 px
 *   src-tauri/icons/filetypes/<type>.icns              macOS, 16-1024 px
 *   src-tauri/icons/filetypes/png/<type>-<size>.png    Linux and previews
 * --preview <dir> also writes contact sheets (white and dark background,
 * actual size and enlarged) to <dir>.
 *
 * Where the icons are used:
 *   Windows  src-tauri/tauri.windows.conf.json installs the .ico files to
 *            $INSTDIR\filetypes; src-tauri/windows/hooks.nsi points each
 *            file type's DefaultIcon at them.
 *   macOS    bundle.macOS.files in src-tauri/tauri.conf.json copies the .icns
 *            files to Contents/Resources/filetype-<type>.icns, named by
 *            CFBundleTypeIconFile in src-tauri/Info.plist. Tauri replaces its
 *            own CFBundleDocumentTypes with that one, so keep it in step with
 *            bundle.fileAssociations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SVG_DIR = path.join(ROOT, 'branding', 'filetypes');
const OUT_DIR = path.join(ROOT, 'src-tauri', 'icons', 'filetypes');
const GLYPHS = JSON.parse(fs.readFileSync(path.join(HERE, 'label-glyphs.json'), 'utf8'));

const COLOURS = {
  page: '#FFFFFF',
  outline: '#C3CDCB',
  fold: '#DFE6E4',
  tile: '#0C1B26',
  light: '#EAF2F6',
  teal: '#2FBFA0',
  gold: '#E3C57E',
  label: '#FFFFFF',
};

export const TYPES = {
  tex: { band: '#0F6B5C', label: 'TEX', title: 'LaTeX document' },
  bib: { band: '#A37A2C', label: 'BIB', title: 'BibTeX bibliography' },
  sty: { band: '#28404D', label: 'STY', title: 'LaTeX style file' },
  cls: { band: '#28404D', label: 'CLS', title: 'LaTeX class file' },
};

/*
 * One layout per drawn size, in pixels of that size (the 256 drawing is also
 * scaled for 128, 512 and 1024). page: outer box [x0, y0, x1, y1]; r: corner
 * radius; fold: size of the folded corner; sw: outline width; tile: [x, y, w,
 * h, radius]; band: top of the coloured band; label: cap height and font, or
 * null; mark: 'full' (vector owl) or the name of a pixel drawing.
 */
const LAYOUTS = {
  256: { page: [32, 8, 224, 248], r: 16, fold: 56, sw: 4, tile: [60, 76, 136, 100, 18], band: 192, label: { font: 'lm10', cap: 30, track: 60 }, mark: 'full', owl: 'bold' },
  64: { page: [8, 2, 56, 62], r: 4, fold: 14, sw: 1, tile: [15, 19, 34, 25, 4.5], band: 48, label: { font: 'lm5', cap: 8, track: 40 }, mark: 'full', owl: 'bold' },
  48: { page: [6, 1, 42, 47], r: 3, fold: 10, sw: 1, tile: [10, 14, 28, 19, 3.5], band: 35, label: { font: 'lm5', cap: 6, track: 30 }, mark: 'px48' },
  32: { page: [4, 1, 28, 31], r: 2, fold: 7, sw: 1, tile: [7, 9, 18, 12, 2.5], band: 23, label: { font: 'lm5', cap: 5, track: 0 }, mark: 'px32' },
  24: { page: [3, 1, 21, 23], r: 2, fold: 5, sw: 1, tile: [5, 7, 14, 9, 2], band: 18, label: null, mark: 'px24' },
  20: { page: [3, 1, 17, 19], r: 1.5, fold: 4, sw: 1, tile: [4, 6, 12, 7, 1.5], band: 15, label: null, mark: 'px20' },
  16: { page: [2, 0, 14, 16], r: 1.5, fold: 4, sw: 1, tile: [4, 5, 8, 6, 1.5], band: 12, label: null, mark: 'px16' },
};

/* Which drawing each output size uses. */
const DRAWING_FOR = { 16: 16, 20: 20, 24: 24, 32: 32, 48: 48, 64: 64, 128: 256, 256: 256, 512: 256, 1024: 256 };
const ICO_SIZES = [256, 128, 64, 48, 32, 24, 20, 16];
const PNG_SIZES = [16, 20, 24, 32, 48, 64, 128, 256];
// macOS icon types: PNG data per size (16-1024, with the Retina doubles).
const ICNS_TYPES = [
  ['icp4', 16], ['ic11', 32], ['icp5', 32], ['ic12', 64], ['icp6', 64],
  ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024],
];

/* The TexOwl mark (two braces, eyes, beak), from branding/texowl. */
const OWL_BOX = [30, 52, 610, 408];
const owlMark = (variant) => {
  const bold = variant === 'bold';
  return [
    `<path fill="${COLOURS.light}" d="M182 52h-25c-44 0-68 27-68 74v48c0 32-12 47-42 56l-17 5v42l17 5c30 9 42 24 42 56v48c0 47 24 74 68 74h25v-50h-15c-18 0-27-10-27-31v-50c0-35-14-59-43-73 29-14 43-38 43-73v-50c0-21 9-31 27-31h15V52Z"/>`,
    `<path fill="${COLOURS.light}" d="M458 52h25c44 0 68 27 68 74v48c0 32 12 47 42 56l17 5v42l-17 5c-30 9-42 24-42 56v48c0 47-24 74-68 74h-25v-50h15c18 0 27-10 27-31v-50c0-35 14-59 43-73-29-14-43-38-43-73v-50c0-21-9-31-27-31h-15V52Z"/>`,
    // The bold variant, for small sizes, has larger eyes set further apart.
    `<circle cx="${bold ? 238 : 247}" cy="232" r="${bold ? 47 : 37}" fill="none" stroke="${COLOURS.teal}" stroke-width="${bold ? 24 : 14}"/>`,
    `<circle cx="${bold ? 402 : 393}" cy="232" r="${bold ? 47 : 37}" fill="none" stroke="${COLOURS.teal}" stroke-width="${bold ? 24 : 14}"/>`,
    `<circle cx="${bold ? 238 : 247}" cy="232" r="${bold ? 16 : 11}" fill="${COLOURS.light}"/>`,
    `<circle cx="${bold ? 402 : 393}" cy="232" r="${bold ? 16 : 11}" fill="${COLOURS.light}"/>`,
    bold
      ? `<path d="M320 292h42l-42 70-42-70h42Z" fill="${COLOURS.gold}"/>`
      : `<path d="M320 279h32l-32 57-32-57h32Z" fill="${COLOURS.gold}"/>`,
  ].join('');
};

/*
 * Pixel drawings of the owl for the smallest sizes, one character per pixel
 * of the tile: w light, t teal, g gold, anything else the tile colour.
 */
const PIXEL_OWLS = {
  px48: [
    '............................',
    '............................',
    '.....www............www.....',
    '....ww................ww....',
    '....ww................ww....',
    '....ww................ww....',
    '....ww...ttt....ttt...ww....',
    '....ww..t...t..t...t..ww....',
    '...ww...t.w.t..t.w.t...ww...',
    '..ww....t...t..t...t....ww..',
    '...ww....ttt....ttt....ww...',
    '....ww......gggg......ww....',
    '....ww.......gg.......ww....',
    '....ww................ww....',
    '....ww................ww....',
    '....ww................ww....',
    '.....www............www.....',
    '............................',
    '............................',
  ],
  px32: [
    '..................',
    '..ww..........ww..',
    '..w............w..',
    '..w..tt....tt..w..',
    '..w.twwt..twwt.w..',
    '.w..twwt..twwt..w.',
    '.w...tt....tt...w.',
    '..w.....gg.....w..',
    '..w............w..',
    '..w............w..',
    '..ww..........ww..',
    '..................',
  ],
  px24: [
    '..............',
    '..ww......ww..',
    '..w........w..',
    '..w.tt..tt.w..',
    '.ww.tt..tt.ww.',
    '..w...gg...w..',
    '..w........w..',
    '..ww......ww..',
    '..............',
  ],
  px20: [
    '............',
    '.ww......ww.',
    '.w.tt..tt.w.',
    'ww.tt..tt.ww',
    '.w...gg...w.',
    '.ww......ww.',
    '............',
  ],
  px16: [
    '........',
    '.tt..tt.',
    '.tt..tt.',
    '...gg...',
    '........',
    '........',
  ],
};
const PIXEL_COLOURS = { w: COLOURS.light, t: COLOURS.teal, g: COLOURS.gold };

const n = (v) => Number(v.toFixed(3)).toString();

function pixelOwl(name, [tx, ty]) {
  const rects = [];
  PIXEL_OWLS[name].forEach((row, y) => {
    // Merge runs of one colour into one rectangle.
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === c) end += 1;
      if (PIXEL_COLOURS[c]) rects.push(`<rect x="${tx + x}" y="${ty + y}" width="${end - x}" height="1" fill="${PIXEL_COLOURS[c]}"/>`);
      x = end;
    }
  });
  return rects.join('');
}

/* The label as outlines, centred on cx with its baseline on y. */
function labelPaths(text, { font, cap, track }, cx, baseline, maxWidth) {
  const glyphs = GLYPHS[font];
  const scale = cap / 686; // cap height of Latin Modern Roman
  let x = 0;
  const placed = [...text].map((ch, i) => {
    const g = glyphs[ch];
    if (!g) throw new Error(`No outline for "${ch}" in label-glyphs.json`);
    const at = x;
    x += g.adv + (i < text.length - 1 ? track : 0);
    return { g, at };
  });
  const first = placed[0];
  const last = placed[placed.length - 1];
  const inkLeft = first.at + first.g.x1;
  const inkRight = last.at + last.g.x2;
  let sx = scale;
  if ((inkRight - inkLeft) * scale > maxWidth) sx = maxWidth / (inkRight - inkLeft);
  const left = cx - ((inkRight - inkLeft) * sx) / 2;
  const body = placed.map(({ g, at }) => `<path transform="translate(${at - inkLeft} 0)" d="${g.d}"/>`).join('');
  return `<g fill="${COLOURS.label}" transform="translate(${n(left)} ${n(baseline)}) scale(${n(sx)} ${n(scale)})">${body}</g>`;
}

/* The drawing for one type at one layout size, as an SVG document. */
export function drawIcon(type, size) {
  const t = TYPES[type];
  const L = LAYOUTS[size];
  const [x0, y0, x1, y1] = L.page;
  const h = L.sw / 2;
  // The outline is drawn inside the page box.
  const a = x0 + h; const b = y0 + h; const c = x1 - h; const d = y1 - h;
  const r = L.r - h;
  const f = L.fold - h;
  const fr = size >= 48 ? r * 0.6 : 0;
  const page = `M${n(a + r)} ${n(b)}H${n(c - f)}L${n(c)} ${n(b + f)}V${n(d - r)}A${n(r)} ${n(r)} 0 0 1 ${n(c - r)} ${n(d)}H${n(a + r)}A${n(r)} ${n(r)} 0 0 1 ${n(a)} ${n(d - r)}V${n(b + r)}A${n(r)} ${n(r)} 0 0 1 ${n(a + r)} ${n(b)}Z`;
  const fold = fr
    ? `M${n(c - f)} ${n(b)}V${n(b + f - fr)}A${n(fr)} ${n(fr)} 0 0 0 ${n(c - f + fr)} ${n(b + f)}H${n(c)}Z`
    : `M${n(c - f)} ${n(b)}V${n(b + f)}H${n(c)}Z`;
  const band = `M${x0} ${L.band}H${x1}V${n(y1 - L.r)}A${L.r} ${L.r} 0 0 1 ${n(x1 - L.r)} ${y1}H${n(x0 + L.r)}A${L.r} ${L.r} 0 0 1 ${x0} ${n(y1 - L.r)}Z`;
  const [tx, ty, tw, th, tr] = L.tile;

  let mark;
  if (L.mark === 'full') {
    const [mx0, my0, mx1, my1] = OWL_BOX;
    const s = Math.min((tw * 0.8) / (mx1 - mx0), (th * 0.74) / (my1 - my0));
    const ox = tx + (tw - (mx1 - mx0) * s) / 2 - mx0 * s;
    const oy = ty + (th - (my1 - my0) * s) / 2 - my0 * s;
    mark = `<g transform="translate(${n(ox)} ${n(oy)}) scale(${n(s)})">${owlMark(L.owl)}</g>`;
  } else {
    mark = pixelOwl(L.mark, [tx, ty]);
  }

  let label = '';
  if (L.label) {
    const bandH = y1 - L.band;
    const baseline = L.band + (bandH + L.label.cap) / 2 - (size >= 64 ? L.sw / 2 : 0.5);
    label = labelPaths(t.label, L.label, (x0 + x1) / 2, Math.round(baseline * 2) / 2, (x1 - x0) - 2 * Math.max(2, L.r));
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<title>${t.title} (${size} px)</title>`,
    `<path d="${page}" fill="${COLOURS.page}" stroke="${COLOURS.outline}" stroke-width="${L.sw}" stroke-linejoin="round"/>`,
    `<path d="${fold}" fill="${COLOURS.fold}" stroke="${COLOURS.outline}" stroke-width="${L.sw}" stroke-linejoin="round"/>`,
    `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="${tr}" fill="${COLOURS.tile}"/>`,
    mark,
    `<path d="${band}" fill="${t.band}"/>`,
    label,
    '</svg>',
    '',
  ].join('\n');
}

/* ------------------------------------------------------------ packing -- */

function packIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); // no palette
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

function packIcns(chunks) {
  const parts = chunks.map(({ type, png }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(8 + parts.reduce((sum, p) => sum + p.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

/* ---------------------------------------------------------------- main -- */

async function loadResvg() {
  try {
    return (await import('@resvg/resvg-js')).Resvg;
  } catch {
    const dir = process.env.TEXOWL_ICON_TOOLS;
    if (dir) return createRequire(path.join(path.resolve(dir), 'package.json'))('@resvg/resvg-js').Resvg;
    throw new Error('Install the rasteriser first: npm install --no-save @resvg/resvg-js (or set TEXOWL_ICON_TOOLS).');
  }
}

function previewSheet(rendered, background, zoom, sizes) {
  const gap = 16;
  const col = (s) => s * zoom;
  const width = sizes.reduce((sum, s) => sum + col(s) + gap, gap);
  const top = col(Math.max(...sizes));
  const rowH = top + gap;
  const rows = Object.keys(TYPES).length;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${rows * rowH + gap}"><rect width="100%" height="100%" fill="${background}"/>`];
  Object.keys(TYPES).forEach((type, row) => {
    let x = gap;
    for (const s of sizes) {
      const png = rendered[type][s].toString('base64');
      parts.push(`<image x="${x}" y="${gap + row * rowH + (top - col(s))}" width="${col(s)}" height="${col(s)}" image-rendering="optimizeSpeed" xlink:href="data:image/png;base64,${png}"/>`);
      x += col(s) + gap;
    }
  });
  parts.push('</svg>');
  return parts.join('');
}

async function main() {
  const args = process.argv.slice(2);
  const svgOnly = args.includes('--svg-only');
  const previewAt = args.includes('--preview') ? args[args.indexOf('--preview') + 1] : null;

  for (const type of Object.keys(TYPES)) {
    fs.mkdirSync(path.join(SVG_DIR, type), { recursive: true });
    for (const size of Object.keys(LAYOUTS)) {
      fs.writeFileSync(path.join(SVG_DIR, type, `${size}.svg`), drawIcon(type, Number(size)));
    }
  }
  if (svgOnly) return;

  const Resvg = await loadResvg();
  const render = (type, px) => {
    const drawing = DRAWING_FOR[px];
    const svg = drawIcon(type, drawing);
    return Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: px } }).render().asPng());
  };

  fs.mkdirSync(path.join(OUT_DIR, 'png'), { recursive: true });
  const rendered = {};
  for (const type of Object.keys(TYPES)) {
    rendered[type] = {};
    for (const px of new Set([...ICO_SIZES, ...PNG_SIZES, ...ICNS_TYPES.map(([, s]) => s)])) rendered[type][px] = render(type, px);
    for (const px of PNG_SIZES) fs.writeFileSync(path.join(OUT_DIR, 'png', `${type}-${px}.png`), rendered[type][px]);
    fs.writeFileSync(path.join(OUT_DIR, `${type}.ico`), packIco(ICO_SIZES.map((size) => ({ size, png: rendered[type][size] }))));
    fs.writeFileSync(path.join(OUT_DIR, `${type}.icns`), packIcns(ICNS_TYPES.map(([kind, size]) => ({ type: kind, png: rendered[type][size] }))));
  }

  if (previewAt) {
    fs.mkdirSync(previewAt, { recursive: true });
    for (const [name, bg] of [['white', '#FFFFFF'], ['dark', '#1F1F1F']]) {
      for (const [zoom, sizes] of [[1, PNG_SIZES], [6, [16, 20, 24, 32, 48]]]) {
        const sheet = previewSheet(rendered, bg, zoom, sizes);
        fs.writeFileSync(path.join(previewAt, `sheet-${name}-x${zoom}.png`), new Resvg(sheet).render().asPng());
      }
    }
  }
  console.log(`File-type icons written to ${path.relative(ROOT, OUT_DIR)} and ${path.relative(ROOT, SVG_DIR)}.`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
