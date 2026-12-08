// Document outline (the Structure tab): the headings of a LaTeX source.

const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?:\[[^\]]*\]\s*)?\{/g;
const MAX_TITLE_LENGTH = 2000;

// True when an unescaped % before `index` on the same line comments it out.
function isCommentedOut(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return /(^|[^\\])(\\\\)*%/.test(text.slice(lineStart, index));
}

// "Nested \textbf{bold} title" -> "Nested bold title"
function plainTitle(raw) {
  const plain = raw
    .replace(/\\\\/g, ' ')
    .replace(/\\[a-zA-Z@]+\*?\s*(\[[^\]]*\])?/g, '')
    .replace(/[{}~]/g, (ch) => (ch === '~' ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim();
  return plain || raw.replace(/\s+/g, ' ').trim();
}

/**
 * Headings of `text` in order: { type, title, index }, where index is the
 * offset of the heading command. Handles starred and short-title forms
 * (\section*{..}, \section[short]{..}), titles with nested braces, and skips
 * headings that are commented out.
 */
export function parseOutline(text) {
  if (!text) return [];
  const items = [];
  HEADING.lastIndex = 0;
  let match;
  while ((match = HEADING.exec(text)) !== null) {
    if (isCommentedOut(text, match.index)) continue;
    const start = HEADING.lastIndex;
    let depth = 1;
    let i = start;
    for (; i < text.length && depth > 0 && i - start < MAX_TITLE_LENGTH; i += 1) {
      const ch = text[i];
      if (ch === '\\') { i += 1; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
    }
    if (depth !== 0) continue;
    items.push({ type: match[1], title: plainTitle(text.slice(start, i - 1)), index: match.index });
  }
  return items;
}
