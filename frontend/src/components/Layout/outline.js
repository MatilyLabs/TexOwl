// Document outline (the Structure tab): the headings of a LaTeX source.

const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|addpart|addchap|addsec)\*?\s*(?:\[(?:[^\][{}]|\{[^{}]*\})*\]\s*)?\{/g;
const MAX_TITLE_LENGTH = 2000;
const LEVEL = { addpart: 'part', addchap: 'chapter', addsec: 'section' };

// Environments whose content is not typeset as LaTeX, and \iffalse blocks:
// a \section inside them is not a heading.
const SKIPPED_BLOCK = /\\begin\s*\{(verbatim\*?|Verbatim\*?|lstlisting|minted|comment)\}[\s\S]*?(?:\\end\s*\{\1\}|$)|\\iffalse\b[\s\S]*?(?:\\fi\b|$)/g;

function skippedRanges(text, commentAt) {
  const ranges = [];
  SKIPPED_BLOCK.lastIndex = 0;
  let match;
  while ((match = SKIPPED_BLOCK.exec(text)) !== null) {
    const lineStart = text.lastIndexOf('\n', match.index - 1) + 1;
    if (commentAt(lineStart) < match.index) {
      // "% \iffalse" starts nothing: look again just after it.
      SKIPPED_BLOCK.lastIndex = match.index + 1;
      continue;
    }
    ranges.push([match.index, match.index + match[0].length]);
    if (match[0].length === 0) SKIPPED_BLOCK.lastIndex += 1;
  }
  return ranges;
}

// Start of the comment on the line starting at `lineStart` (an unescaped %),
// or Infinity. Each line is scanned once, however many headings it holds.
function commentFinder(text) {
  const cache = new Map();
  return (lineStart) => {
    if (cache.has(lineStart)) return cache.get(lineStart);
    let result = Infinity;
    for (let i = lineStart; i < text.length && text[i] !== '\n'; i += 1) {
      if (text[i] === '\\') { i += 1; continue; }
      if (text[i] === '%') { result = i; break; }
    }
    cache.set(lineStart, result);
    return result;
  };
}

// The argument of `\name{...}` at `start` (index of the brace), or null when
// it does not close before `limit`.
function braced(text, start, limit) {
  let depth = 0;
  for (let i = start; i < limit; i += 1) {
    const ch = text[i];
    if (ch === '\\') { i += 1; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) return text.slice(start + 1, i); }
  }
  return null;
}

// "Nested \textbf{bold} title \label{x}" -> "Nested bold title"
export function plainTitle(raw) {
  let text = raw
    // Commands whose argument is not part of the visible title.
    .replace(/\\(label|index|footnote|protect\\footnote|thanks)\s*(\[[^\]]*\])?\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
    // \texorpdfstring{TeX version}{PDF version}: keep the first.
    .replace(/\\texorpdfstring\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '$1')
    .replace(/\\\\(\[[^\]]*\])?/g, ' ')
    // Escaped braces stay visible: park them so group braces can go.
    .replace(/\\\{/g, '\u0001').replace(/\\\}/g, '\u0002')
    .replace(/\\([%&$#_])/g, '$1')
    .replace(/\\['`^"~=.]\s*\{?([a-zA-Z])\}?/g, '$1')
    .replace(/\\[a-zA-Z@]+\*?\s*(\[[^\]]*\])?/g, '')
    .replace(/~/g, ' ');
  text = text.replace(/[{}]/g, '').replace(/\u0001/g, '{').replace(/\u0002/g, '}')
    .replace(/\s+/g, ' ')
    .trim();
  return text || raw.replace(/\s+/g, ' ').trim();
}

/**
 * Headings of `text` in order: { type, title, index }, where index is the
 * offset of the heading command. Handles starred and short-title forms
 * (\section*{..}, \section[short]{..}), titles with nested braces, and skips
 * headings that are commented out or inside verbatim/comment/\iffalse blocks.
 */
export function parseOutline(text) {
  if (!text) return [];
  const items = [];
  const commentAt = commentFinder(text);
  const ranges = skippedRanges(text, commentAt);
  let rangeIndex = 0;
  // Start of the line holding the current match, found by walking forward
  // (matches come in order), so a very long line is not rescanned per match.
  let lineStart = 0;
  let scanned = 0;
  HEADING.lastIndex = 0;
  let match;
  while ((match = HEADING.exec(text)) !== null) {
    const at = match.index;
    while (rangeIndex < ranges.length && ranges[rangeIndex][1] <= at) rangeIndex += 1;
    if (rangeIndex < ranges.length && ranges[rangeIndex][0] <= at) continue;
    for (; scanned < at; scanned += 1) if (text[scanned] === '\n') lineStart = scanned + 1;
    if (commentAt(lineStart) < at) continue;

    const open = HEADING.lastIndex - 1;
    const title = braced(text, open, Math.min(text.length, open + MAX_TITLE_LENGTH));
    if (title == null) continue;
    HEADING.lastIndex = open + title.length + 2;
    items.push({ type: LEVEL[match[1]] || match[1], title: plainTitle(title), index: at });
  }
  return items;
}
