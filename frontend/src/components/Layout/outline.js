// Document outline (the Structure tab): the headings of a LaTeX source.

const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|addpart|addchap|addsec)\*?\s*(?:\[(?:[^\][{}]|\{[^{}]*\})*\]\s*)?\{/g;
const MAX_TITLE_LENGTH = 2000;
const LEVEL = { addpart: 'part', addchap: 'chapter', addsec: 'section' };

// Parts of the source that are not typeset as LaTeX, so a \section inside
// them is not a heading: verbatim-like environments, \verb|...|, and the
// dead branch of \iffalse ... \else ... \fi.
const SKIP_START = /\\begin\s*\{(verbatim\*?|Verbatim\*?|lstlisting|minted|comment)\}|\\iffalse(?![a-zA-Z@])|\\verb(?![a-zA-Z@])\*?/g;
// What TeX looks at while it skips a dead branch: conditionals (and comments).
const CONDITIONAL = /\\(if[a-zA-Z@]*|else|fi)(?![a-zA-Z@])|\\[^]|%/g;
// Commands named \if... that are not TeX conditionals: they take braces and
// no \fi (ifthen, etoolbox, babel, KOMA-Script), or are ordinary macros
// (\iff, the "if and only if" arrow).
const BRACE_STYLE_IF = new Set([
  'iff', 'iflanguage', 'ifoot', 'ifthispageodd', 'ifstr',
  'ifthenelse', 'ifdef', 'ifundef', 'ifcsdef', 'ifcsundef', 'ifdefmacro', 'ifcsmacro',
  'ifdefempty', 'ifcsempty', 'ifdefvoid', 'ifcsvoid', 'ifdefstring', 'ifcsstring',
  'ifdefequal', 'ifcsequal', 'ifdefstrequal', 'ifstrequal', 'ifstrempty', 'ifblank',
  'ifbool', 'iftoggle', 'ifboolexpr', 'ifboolexpe', 'ifnumcomp', 'ifnumequal',
  'ifnumgreater', 'ifnumless', 'ifnumodd', 'ifdimcomp', 'ifdimequal', 'ifdimgreater',
  'ifdimless', 'ifinlist', 'ifinlistcs', 'ifpatchable', 'ifdefcounter', 'ifcscounter',
  'ifltxcounter', 'ifdeflength', 'ifcslength', 'ifdefdimen', 'ifcsdimen', 'ifrmnum',
]);
// "\let\ifdraft\iffalse" names a conditional; it does not start one.
const LET_BEFORE = /\\let\s*\\[a-zA-Z@]+\s*=?\s*$/;
// So do "\newif\ifdraft" and the first name after \let.
const NAMED_BEFORE = /\\(?:newif|let)\s*$/;
const namesConditional = (text, at) => {
  const before = text.slice(Math.max(0, at - 80), at);
  return NAMED_BEFORE.test(before) || LET_BEFORE.test(before);
};

// End of the environment `name` that begins before `from`.
function endOfEnvironment(text, name, from) {
  const end = new RegExp(`\\\\end\\s*\\{${name.replace('*', '\\*')}\\}`, 'g');
  end.lastIndex = from;
  return end.exec(text) ? end.lastIndex : text.length;
}

// End of \verb<c>...<c>, where `from` is the index of the delimiter <c>.
// \verb cannot span lines.
function endOfVerb(text, from, lineEnd) {
  for (let i = from + 1; i < lineEnd; i += 1) if (text[i] === text[from]) return i + 1;
  return Math.max(from, lineEnd);
}

// End of the branch \iffalse skips: its own \else (what follows is live
// again) or \fi, past the conditionals nested inside it.
function endOfDeadBranch(text, from) {
  CONDITIONAL.lastIndex = from;
  let depth = 0;
  let match;
  while ((match = CONDITIONAL.exec(text)) !== null) {
    if (match[0] === '%') {
      const lineEnd = text.indexOf('\n', match.index);
      if (lineEnd === -1) return text.length;
      CONDITIONAL.lastIndex = lineEnd;
    } else if (match[1] === 'fi') {
      if (depth === 0) return CONDITIONAL.lastIndex;
      depth -= 1;
    } else if (match[1] === 'else') {
      if (depth === 0) return CONDITIONAL.lastIndex;
    } else if (match[1] && !BRACE_STYLE_IF.has(match[1]) && !namesConditional(text, match.index)) {
      depth += 1;
    }
  }
  return text.length;
}

function skippedRanges(text, commentAt) {
  const ranges = [];
  // Matches come in order, so line starts and ends are found by walking
  // forward once (a very long line is not rescanned per match).
  let lineStart = 0;
  let scanned = 0;
  let lineEnd = -1;
  const endOfLine = (from) => {
    if (lineEnd < from) {
      lineEnd = text.indexOf('\n', from);
      if (lineEnd === -1) lineEnd = text.length;
    }
    return lineEnd;
  };
  SKIP_START.lastIndex = 0;
  let match;
  while ((match = SKIP_START.exec(text)) !== null) {
    const at = match.index;
    const after = SKIP_START.lastIndex;
    for (; scanned < at; scanned += 1) if (text[scanned] === '\n') lineStart = scanned + 1;
    if (commentAt(lineStart) < at) continue; // "% \iffalse" starts nothing
    let end;
    if (match[1]) {
      end = endOfEnvironment(text, match[1], after);
    } else if (match[0].startsWith('\\verb')) {
      end = endOfVerb(text, after, endOfLine(after));
    } else {
      if (LET_BEFORE.test(text.slice(Math.max(0, at - 80), at))) continue;
      end = endOfDeadBranch(text, after);
    }
    ranges.push([at, end]);
    SKIP_START.lastIndex = Math.max(end, after);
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
 * offset of the heading command in the editor, which counts every line break
 * as one character (so "\r\n" in a Windows file is one). Handles starred and
 * short-title forms (\section*{..}, \section[short]{..}), titles with nested
 * braces, and skips headings that are commented out or inside
 * verbatim/comment/\verb/\iffalse.
 */
export function parseOutline(source) {
  if (!source) return [];
  const text = source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source;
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
