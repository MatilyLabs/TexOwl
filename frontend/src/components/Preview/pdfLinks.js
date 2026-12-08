// Links in the compiled PDF (hyperref): table of contents entries,
// \ref and \cite jumps, and web addresses.

/** A web or mail address that is safe to hand to the browser, or null. */
export function safeExternalUrl(url) {
  if (typeof url !== 'string') return null;
  return /^(https?:\/\/|mailto:)/i.test(url.trim()) ? url.trim() : null;
}

/**
 * The clickable areas among a page's annotations (as pdf.js returns them):
 * { rect: [x1, y1, x2, y2] in PDF points, url } for an address,
 * { rect, dest } for a place in the document.
 */
export function linkAreas(annotations) {
  const areas = [];
  for (const annotation of annotations || []) {
    if (annotation?.subtype !== 'Link') continue;
    const { rect } = annotation;
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) continue;
    const url = safeExternalUrl(annotation.url);
    if (url) areas.push({ rect, url });
    else if (typeof annotation.dest === 'string' || Array.isArray(annotation.dest)) areas.push({ rect, dest: annotation.dest });
  }
  return areas;
}

/**
 * Where an explicit PDF destination points on its page:
 * [page reference, { name: 'XYZ' | 'Fit' | 'FitH' | ... }, ...numbers].
 * Returns the distance from the bottom of the page in PDF points (PDF
 * coordinates start at the bottom), or null for "the top of the page".
 */
export function destinationHeight(destination) {
  if (!Array.isArray(destination)) return null;
  const mode = destination[1]?.name;
  let top = null;
  if (mode === 'XYZ') top = destination[3];
  else if (mode === 'FitH' || mode === 'FitBH') top = destination[2];
  else if (mode === 'FitR') top = destination[5];
  return Number.isFinite(top) ? top : null;
}
