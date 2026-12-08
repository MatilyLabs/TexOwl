// Document outline (the Structure tab): the headings of a LaTeX source.

const HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|addpart|addchap|addsec)\*?\s*(?:\[(?:[^\][{}]|\{[^{}]*\})*\]\s*)?\{/g;
const MAX_TITLE_LENGTH = 2000;
const LEVEL = { addpart: 'part', addchap: 'chapter', addsec: 'section' };

// Parts of the source that are not typeset as LaTeX, so a \section inside
// them is not a heading: verbatim-like environments, \verb|...|, and the
// dead branch of a conditional: \iffalse ... up to its \else or \fi, and
// the \else ... \fi of \iftrue.
// One pass reads what matters for that: the start of a verbatim part, the
// conditionals, comments, and any other command (so that the "\\" before
// "\\iffalse" and the "\%" of "50\%" are taken as a whole).
const TOKEN = /\\begin\s*\{(verbatim\*?|Verbatim\*?|lstlisting|minted|comment)\}|\\verb(?![a-zA-Z@])\*?|\\(if[a-zA-Z@]*|else|fi)(?![a-zA-Z@])|\\[^]|%/g;
// What TeX itself knows as a conditional: its primitives (TeX, e-TeX and the
// engines) and the engine tests of the iftex package (\let\ifpdf\iftrue).
// These need a \fi whatever follows them.
const TEX_CONDITIONAL = new Set([
  'if', 'ifx', 'ifnum', 'ifdim', 'ifcat', 'ifodd', 'ifcase', 'iftrue', 'iffalse',
  'ifvmode', 'ifhmode', 'ifmmode', 'ifinner', 'ifvoid', 'ifhbox', 'ifvbox', 'ifeof',
  'ifdefined', 'ifcsname', 'iffontchar', 'ifincsname', 'ifprimitive', 'ifpdfprimitive',
  'ifabsnum', 'ifabsdim', 'ifpdfabsnum', 'ifpdfabsdim', 'ifcondition',
  'ifpdf', 'ifpdftex', 'ifxetex', 'ifluatex', 'iftutex',
]);
// The \if... names the document defines itself: a conditional with \newif,
// a macro with \def\ifmy, \newcommand{\ifmy} and the like.
const DEFINITION = /\\(newif|[egx]?def|(?:new|renew|provide)(?:command|robustcmd)|DeclareRobustCommand|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand)\*?\s*\{?\s*\\(if[a-zA-Z@]+)/g;
// Well-known \if... macros that are not conditionals and have no \fi
// (ifthen, etoolbox, babel, KOMA-Script; \iff is the "if and only if"
// arrow). They are listed for the forms where no brace follows the name,
// such as "\iff b", "\ifdef\foo{..}{..}" and "\ifoot[..]{..}".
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

// Does the command \name at `at`, which ends at `after`, open a conditional
// that has its own \else and \fi? TeX goes by what the name means at that
// point: a primitive or a \newif name does, any other \if... is a macro
// (\ifthenelse{..}{..}{..}, \ifdraft{..}{..}, \iffieldundef{..}{..}{..}).
// The text does not show what packages define, so a name it does not define
// is judged by its form: a macro takes its arguments in braces, a
// conditional made with \newif is followed by something else. A wrong guess
// of "macro" shows a heading too many; a wrong guess of "conditional" would
// hide every heading after it.
function opensConditional(text, name, at, after, definitions) {
  if (namesConditional(text, at)) return false;
  if (TEX_CONDITIONAL.has(name)) return true;
  const defined = definitions().get(name); // true: \newif, false: a macro
  if (defined !== undefined) return defined;
  if (BRACE_STYLE_IF.has(name)) return false;
  let next = after;
  while (text[next] === ' ' || text[next] === '\t') next += 1;
  return text[next] !== '{';
}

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

function skippedRanges(text) {
  const ranges = [];
  // The conditionals open in live text, innermost last: true for \iftrue,
  // whose \else branch is dead. The branches of the others are all shown.
  const open = [];
  let deadFrom = -1; // start of the dead branch being skipped, or -1
  let depth = 0; // conditionals opened inside that dead branch
  // Matches come in order, so the end of a line is found by walking forward
  // once (a very long line is not rescanned per match).
  let lineEnd = -1;
  const endOfLine = (from) => {
    if (lineEnd < from) {
      lineEnd = text.indexOf('\n', from);
      if (lineEnd === -1) lineEnd = text.length;
    }
    return lineEnd;
  };
  let defined = null; // read once, when the first \if... name asks
  const definitions = () => {
    if (!defined) defined = new Map(Array.from(text.matchAll(DEFINITION), (found) => [found[2], found[1] === 'newif']));
    return defined;
  };
  TOKEN.lastIndex = 0;
  let match;
  while ((match = TOKEN.exec(text)) !== null) {
    const at = match.index;
    const after = TOKEN.lastIndex;
    const word = match[2];
    if (match[0] === '%') { // a comment: "% \iffalse" starts nothing
      TOKEN.lastIndex = endOfLine(at);
      continue;
    }
    const opens = Boolean(word) && word.startsWith('if') && opensConditional(text, word, at, after, definitions);
    if (deadFrom >= 0) {
      // TeX reads a dead branch for conditionals only, so \verb and
      // verbatim mean nothing here. The branch ends at its own \else (what
      // follows is live again) or \fi, past the conditionals inside it.
      if (opens) {
        depth += 1;
      } else if (word === 'fi' && depth > 0) {
        depth -= 1;
      } else if ((word === 'fi' || word === 'else') && depth === 0) {
        ranges.push([deadFrom, after]);
        deadFrom = -1;
        if (word === 'else') open.push(false);
      }
    } else if (match[1]) {
      const end = endOfEnvironment(text, match[1], after);
      ranges.push([at, end]);
      TOKEN.lastIndex = end;
    } else if (match[0].startsWith('\\verb')) {
      const end = endOfVerb(text, after, endOfLine(after));
      ranges.push([at, end]);
      TOKEN.lastIndex = Math.max(end, after);
    } else if (opens) {
      if (word === 'iffalse') deadFrom = at;
      else open.push(word === 'iftrue');
    } else if (word === 'else') {
      // The dead branch that starts here runs to the \fi of its \iftrue.
      if (open[open.length - 1]) { open.pop(); deadFrom = at; }
    } else if (word === 'fi') {
      open.pop();
    }
  }
  if (deadFrom >= 0) ranges.push([deadFrom, text.length]);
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
 * braces, and skips headings that are commented out, inside
 * verbatim/comment/\verb, or in the dead branch of \iffalse or \iftrue.
 */
export function parseOutline(source) {
  if (!source) return [];
  const text = source.includes('\r') ? source.replace(/\r\n?/g, '\n') : source;
  const items = [];
  const commentAt = commentFinder(text);
  const ranges = skippedRanges(text);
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
