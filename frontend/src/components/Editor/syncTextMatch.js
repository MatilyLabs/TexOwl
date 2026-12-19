/**
 * Matching text between the PDF and the LaTeX source, to make SyncTeX jumps
 * land on a word instead of a whole line.
 *
 * SyncTeX answers with a line only (its column is always -1 with pdfTeX),
 * and a paragraph is often one long source line, so a jump by line alone
 * lands on the start of the paragraph. The word under the click, with a few
 * words around it, is looked up in the source near that line; the other way
 * round, the words at the cursor are looked up in the PDF text near the
 * place SyncTeX names.
 *
 * Both sides are reduced to letters and digits only, lower case, without
 * accents, with ligatures spelled out, so that "ﬂourishing", "na\"ive",
 * "\textbf{word}" and a word broken over two source lines all compare equal
 * to what the PDF shows. Matches must start and end on word boundaries.
 */

/** Letters and digits of `text`, lower case, without accents or ligatures. */
export function foldText(text) {
  let out = '';
  for (const ch of String(text ?? '')) out += foldChar(ch);
  return out;
}

function foldChar(ch) {
  if (ch < '\x80') return /[A-Za-z0-9]/.test(ch) ? ch.toLowerCase() : '';
  return ch.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

const isMark = (ch) => /^\p{M}+$/u.test(ch);

/**
 * Builds a searchable text. `add(text, position, endPosition)` appends the
 * folded letters of `text`, each remembering where it came from;
 * `gap()` marks a word boundary.
 */
function makeHay() {
  const hay = { text: '', at: [], end: [], starts: [] };
  let gap = true;
  hay.add = (text, position, endPosition) => {
    for (const c of foldText(text)) {
      hay.text += c;
      hay.at.push(position);
      hay.end.push(endPosition);
      hay.starts.push(gap);
      gap = false;
    }
  };
  hay.gap = () => { gap = true; };
  return hay;
}

// Commands whose argument never appears in the PDF as written.
const HIDDEN_ARGUMENT = new Set([
  'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref',
  'cite', 'citep', 'citet', 'citeauthor', 'citeyear', 'nocite', 'parencite', 'textcite', 'autocite',
  'includegraphics', 'input', 'include', 'begin', 'end',
  'usepackage', 'documentclass', 'bibliography', 'bibliographystyle', 'addbibresource',
  'hspace', 'vspace', 'setlength', 'addtolength', 'setcounter', 'addtocounter',
  'newcommand', 'renewcommand', 'providecommand', 'pagestyle', 'thispagestyle',
  'color', 'textcolor', 'hypersetup', 'graphicspath', 'linespread',
]);
// \'e, \"o, \^o ...: the letter that follows belongs to the same word.
const ACCENTS = new Set(["'", '"', '^', '`', '~', '=', '.', 'H', 'c', 'k', 'u', 'v', 'd', 'b', 'r', 't']);
const COMMAND = /[A-Za-z@]+/y;

// Skips one group ({...} or [...]) after optional spaces; returns where the
// group ends, or `i` when there is none.
function skipGroup(source, i, open, close, limit) {
  let j = i;
  while (j < limit && (source[j] === ' ' || source[j] === '\t')) j += 1;
  if (source[j] !== open) return i;
  let depth = 0;
  for (; j < limit; j += 1) {
    if (source[j] === '\\') { j += 1; continue; }
    if (source[j] === open) depth += 1;
    else if (source[j] === close && --depth === 0) return j + 1;
  }
  return limit;
}

/**
 * The text TeX would print from `source[from, to)`, roughly: commands and
 * comments left out, the arguments of formatting commands kept.
 */
function sourceHay(source, from, to) {
  const hay = makeHay();
  let i = from;
  while (i < to) {
    const ch = source[i];
    if (ch === '%') {
      const lineEnd = source.indexOf('\n', i);
      i = lineEnd === -1 || lineEnd > to ? to : lineEnd;
      hay.gap();
      continue;
    }
    if (ch === '\\') {
      COMMAND.lastIndex = i + 1;
      const command = COMMAND.exec(source);
      if (command && !(command[0].length === 1 && ACCENTS.has(command[0]) && /[{\s]/.test(source[i + 2] ?? ''))) {
        const name = command[0];
        i = command.index + name.length;
        if (name !== 'item') i = skipGroup(source, i, '[', ']', to);
        if (HIDDEN_ARGUMENT.has(name)) {
          i = skipGroup(source, i, '{', '}', to);
          if (name === 'begin') i = skipGroup(source, i, '[', ']', to);
        }
        hay.gap();
        continue;
      }
      const symbol = source[i + 1] ?? '';
      if (ACCENTS.has(symbol)) {
        // \'e, \'{e}, \c c: the accented letter joins the word.
        let j = i + 2;
        while (j < to && source[j] === ' ') j += 1;
        if (source[j] === '{' && source[j + 2] === '}') {
          hay.add(source[j + 1], j + 1, j + 2);
          i = j + 3;
        } else {
          i = j;
        }
        continue;
      }
      i += 2;
      // \- (a hyphenation point) and \/ do not end a word.
      if (symbol !== '-' && symbol !== '/') hay.gap();
      continue;
    }
    const code = source.codePointAt(i);
    const char = String.fromCodePoint(code);
    if (foldText(char)) hay.add(char, i, i + char.length);
    else if (!isMark(char)) hay.gap();
    i += char.length;
  }
  return hay;
}

/** Offsets where each line of `text` starts. */
function lineStarts(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

// 1-based line number of `offset`.
function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid; else high = mid - 1;
  }
  return low + 1;
}

const wordsOf = (text) => String(text ?? '').split(/\s+/).map(foldText).filter(Boolean);

/**
 * Where the clicked word is in `hay`, trying the most context first. Of
 * several places, the one with the lowest `distance(index)` wins.
 * @returns {{start: number, length: number}|null} folded positions
 */
function findWord(hay, clicked, distance, { aloneWithin = Infinity } = {}) {
  const word = foldText(clicked?.word);
  if (!word) return null;
  const before = wordsOf(clicked.before);
  const after = wordsOf(clicked.after);
  const levels = [
    [before.join(''), after.join('')],
    [before.slice(-1).join(''), after.slice(0, 1).join('')],
    ['', after.slice(0, 1).join('')],
    [before.slice(-1).join(''), ''],
    ['', ''],
  ];
  const tried = new Set();
  for (const [lead, tail] of levels) {
    const key = `${lead}|${tail}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const alone = !lead && !tail;
    // One or two letters alone are found everywhere.
    if (alone && word.length < 3) continue;
    const needle = lead + word + tail;
    // A word cut by a hyphen at the end of a PDF line ends inside a word.
    const openEnd = clicked.partial && !tail;
    let best = null;
    for (let k = hay.text.indexOf(needle); k !== -1; k = hay.text.indexOf(needle, k + 1)) {
      const next = k + needle.length;
      if (!hay.starts[k]) continue;
      if (!openEnd && next < hay.text.length && !hay.starts[next]) continue;
      const start = k + lead.length;
      const d = distance(start);
      if (alone && d > aloneWithin) continue;
      if (!best || d < best.d) best = { start, length: word.length, d };
    }
    if (best) return { start: best.start, length: best.length };
  }
  // "footnote1": a footnote mark (or similar superscript number) printed
  // against the word; the source has the word alone.
  const bare = /^(.*\p{L})\p{N}+$/u.exec(word);
  if (bare) return findWord(hay, { ...clicked, word: bare[1] }, distance, { aloneWithin });
  return null;
}

/**
 * The clicked word in the source, searched on SyncTeX's line first and then
 * in the lines around it.
 * @param {string} source the whole file
 * @param {number} line 1-based line SyncTeX gave
 * @param {{word: string, before?: string, after?: string, partial?: boolean}} clicked
 *        the word under the click and a few words on each side of it, as the PDF shows them
 * @returns {{from: number, to: number}|null} the word's offsets in `source`
 */
export function findClickedText(source, line, clicked, { around = 12 } = {}) {
  if (typeof source !== 'string' || !clicked?.word) return null;
  const starts = lineStarts(source);
  const target = Math.max(1, Math.min(Math.round(line) || 1, starts.length));
  const from = starts[Math.max(0, target - 1 - around)];
  const lastLine = Math.min(starts.length, target + around);
  const to = lastLine < starts.length ? starts[lastLine] : source.length;
  const hay = sourceHay(source, from, to);
  const distance = (k) => Math.abs(lineAt(starts, hay.at[k]) - target);
  // A short word on its own is trusted only close to SyncTeX's line.
  const found = findWord(hay, clicked, distance, { aloneWithin: 2 });
  if (!found) return null;
  return { from: hay.at[found.start], to: hay.end[found.start + found.length - 1] };
}

/**
 * The word at `index` in a line of PDF text, with up to `count` words on
 * each side. Null when `index` is on a space.
 */
export function wordAt(text, index, count = 3) {
  if (typeof text !== 'string' || !text) return null;
  let i = Math.max(0, Math.min(Math.floor(index) || 0, text.length));
  const space = (k) => k < 0 || k >= text.length || /\s/.test(text[k]);
  if (space(i)) {
    if (!space(i - 1)) i -= 1;
    else return null;
  }
  let start = i;
  while (!space(start - 1)) start -= 1;
  let end = i + 1;
  while (!space(end)) end += 1;
  const word = text.slice(start, end);
  const before = text.slice(0, start).trim().split(/\s+/).filter(Boolean).slice(-count);
  const afterText = text.slice(end);
  const after = afterText.trim().split(/\s+/).filter(Boolean).slice(0, count);
  return {
    word,
    before: before.join(' '),
    after: after.join(' '),
    // "docu-" at the end of a line: the rest of the word is on the next line.
    partial: /[-\u2010\u00ad]$/.test(word) && !afterText.trim(),
  };
}

/**
 * The words of the source at offset `pos` (the cursor), as a PDF would show
 * them: the word there and up to `count` words on each side.
 */
export function wordsAround(source, pos, count = 2) {
  if (typeof source !== 'string') return null;
  const at = Math.max(0, Math.min(pos, source.length));
  const starts = lineStarts(source);
  const line = lineAt(starts, at);
  const from = starts[Math.max(0, line - 2)];
  const to = line + 1 < starts.length ? starts[line + 1] : source.length;
  const hay = sourceHay(source, from, to);
  // Words: runs of folded letters between boundaries.
  const words = [];
  for (let k = 0; k < hay.text.length; k += 1) {
    if (hay.starts[k] || !words.length) words.push({ text: '', from: hay.at[k], to: hay.end[k] });
    const word = words[words.length - 1];
    word.text += hay.text[k];
    word.to = hay.end[k];
  }
  if (!words.length) return null;
  const lineStart = starts[line - 1];
  const lineEnd = line < starts.length ? starts[line] : source.length;
  let index = words.findIndex((word) => word.from <= at && at <= word.to);
  if (index === -1) index = words.findIndex((word) => word.from >= at && word.from < lineEnd);
  if (index === -1) {
    for (let k = words.length - 1; k >= 0; k -= 1) {
      if (words[k].to <= at && words[k].to > lineStart) { index = k; break; }
    }
  }
  if (index === -1) return null;
  return {
    word: words[index].text,
    before: words.slice(Math.max(0, index - count), index).map((word) => word.text).join(' '),
    after: words.slice(index + 1, index + 1 + count).map((word) => word.text).join(' '),
  };
}

/**
 * The words `hint` (see wordsAround) in runs of PDF text given in reading
 * order: [{str, newLine}] where `newLine` says the run starts a new line.
 * `distance(runIndex)` ranks several places (lower is better).
 * @returns {{run: number, from: number, to: number}|null} the word's run and
 *          character offsets in that run's `str`
 */
export function findInTextRuns(runs, hint, distance = () => 0) {
  if (!Array.isArray(runs) || !hint?.word) return null;
  const hay = makeHay();
  const hyphen = /^[-\u2010\u00ad]$/;
  runs.forEach((run, index) => {
    const str = String(run?.str ?? '');
    const previous = index > 0 ? String(runs[index - 1]?.str ?? '') : '';
    // A line ending in a hyphen goes on with the same word.
    if (run?.newLine && !hyphen.test(previous.slice(-1))) hay.gap();
    let offset = 0;
    for (const char of str) {
      const last = offset + char.length === str.length;
      if (foldText(char)) hay.add(char, { run: index, offset }, offset + char.length);
      else if (!isMark(char) && !(last && hyphen.test(char))) hay.gap();
      offset += char.length;
    }
  });
  const found = findWord(hay, hint, (k) => distance(hay.at[k].run));
  if (!found) return null;
  const first = hay.at[found.start];
  const lastIndex = found.start + found.length - 1;
  const last = hay.at[lastIndex];
  // A word broken over two lines is marked on its first part.
  const to = last.run === first.run ? hay.end[lastIndex] : String(runs[first.run].str).length;
  return { run: first.run, from: first.offset, to };
}
