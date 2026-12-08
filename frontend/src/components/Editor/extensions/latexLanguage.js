import { StreamLanguage } from '@codemirror/language';
import { Tag } from '@lezer/highlight';

/**
 * TexOwl's own LaTeX and BibTeX tokenizers.
 *
 * The legacy stex mode only separates commands, brackets and comments. These
 * parsers tell apart the token kinds the Dusk Contrast palette colors:
 *
 *   keyword        structural commands  \begin \section \usepackage, & ~
 *   macroName      every other command  \frac \centering
 *   typeName       environment and package names  equation, amsmath
 *   heading        chapter / section / caption text
 *   labelName      label, ref and cite keys, input paths, BibTeX entry keys
 *   texMath        math between $ $, \( \), \[ \] or in math environments
 *   number         numbers in text and options
 *   texOption      contents of [optional] arguments
 *   comment, bracket, string (BibTeX values), attributeName (BibTeX fields)
 */
export const texMath = Tag.define();
export const texOption = Tag.define();
export const texVerbatim = Tag.define(); // \verb|...|: shown as plain text

const STRUCTURE = new Set([
  'documentclass', 'usepackage', 'RequirePackage', 'begin', 'end',
  'part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph',
  'caption', 'title', 'author', 'date', 'maketitle', 'tableofcontents', 'appendix',
  'item', 'printbibliography', 'bibliography', 'bibliographystyle',
  'newcommand', 'renewcommand', 'providecommand', 'newenvironment', 'renewenvironment', 'DeclareMathOperator',
]);
const HEADING = new Set([
  'part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph',
  'caption', 'title',
]);
const PACKAGE = new Set(['documentclass', 'usepackage', 'RequirePackage', 'bibliographystyle']);
const REFERENCE = new Set([
  'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'vref',
  'cite', 'citep', 'citet', 'textcite', 'parencite', 'autocite', 'footcite', 'citeauthor', 'citeyear', 'nocite',
  'input', 'include', 'includeonly', 'subfile', 'includegraphics', 'addbibresource', 'bibliography',
  'url', 'href', 'path', 'nolinkurl',
]);
// Their argument is a URL or a path: % is an ordinary character there.
const URL_LIKE = new Set(['url', 'href', 'path', 'nolinkurl']);
// \verb|...|, \lstinline|...|, \mintinline{python}|...|, \url|...| and
// \path|...|: literal text between two delimiters.
const INLINE_VERBATIM = new Set(['verb', 'lstinline', 'mintinline', 'url', 'path']);
const MATH_ENV = /^(equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|math|split)\*?$/;

export function startLatex() {
  return {
    math: null,      // null | '$' | '$$' | 'paren' | 'bracket' | 'env'
    pending: null,   // token type for the next {group}: 'heading' | 'labelName' | 'typeName'
    envAction: null, // 'begin' | 'end' while waiting for an environment name
    arg: null,       // token type while inside a colored {group}
    argDepth: 0,
    argText: '',
    argEnv: null,    // the \begin or \end this group belongs to
    literal: false,  // the next (or current) colored {group} is a URL: % is text
    verbatim: null,  // the name of an INLINE_VERBATIM command, right after it
    option: false,   // inside [ ... ]
  };
}

export function latexToken(stream, state) {
  // Right after \verb, \lstinline and the like: the text up to the closing
  // delimiter is literal (a % in it starts no comment, a { opens nothing).
  if (state.verbatim) {
    const command = state.verbatim;
    state.verbatim = null;
    if (!stream.sol()) {
      const urlLike = URL_LIKE.has(command);
      if (command === 'lstinline' || command === 'mintinline') stream.match(/^\[[^\]]*\]/);
      if (command === 'mintinline') stream.match(/^\{[^{}]*\}/); // the language
      const delimiter = stream.peek();
      // \url{...} is coloured as an argument below. \path is also a TikZ
      // command, which is never followed directly by a delimiter allowed here.
      if (delimiter && !(urlLike ? /[\sA-Za-z{[(<;\\]/ : /[\sA-Za-z]/).test(delimiter)) {
        stream.next();
        if (command === 'mintinline' && delimiter === '{') {
          // minted reads up to the matching brace.
          let depth = 1;
          while (depth > 0 && !stream.eol()) {
            const next = stream.next();
            if (next === '{') depth += 1;
            else if (next === '}') depth -= 1;
          }
        } else {
          // listings ends \lstinline{...} at the first "}".
          const closing = command === 'lstinline' && delimiter === '{' ? '}' : delimiter;
          if (stream.skipTo(closing)) stream.next();
          else stream.skipToEnd();
        }
        state.pending = null;
        state.literal = false;
        return 'texVerbatim';
      }
      if (stream.pos > stream.start) return 'texOption';
    }
  }

  // Inside a colored argument such as \section{...} or \label{...}.
  if (state.arg) {
    const ch = stream.peek();
    if (ch === '}') {
      stream.next();
      state.argDepth -= 1;
      if (state.argDepth === 0) {
        if (state.argEnv && MATH_ENV.test(state.argText.trim())) {
          state.math = state.argEnv === 'begin' ? 'env' : null;
        }
        state.arg = null;
        state.argEnv = null;
        state.argText = '';
        state.literal = false;
        return 'bracket';
      }
      return 'bracket';
    }
    if (ch === '{') { stream.next(); state.argDepth += 1; return 'bracket'; }
    if (ch === '%' && !state.literal) { stream.skipToEnd(); return 'comment'; }
    if (ch === '\\' && state.arg === 'heading') {
      stream.next();
      if (!stream.match(/^[a-zA-Z@]+\*?/)) stream.next();
      return 'macroName';
    }
    if (ch === '$' && state.arg === 'heading') {
      stream.next();
      stream.match(/^[^$]*\$?/);
      return 'texMath';
    }
    const start = stream.pos;
    stream.eatWhile(state.arg === 'heading' ? /[^{}%\\$]/ : state.literal ? /[^{}]/ : /[^{}%]/);
    if (stream.pos === start) stream.next();
    state.argText += stream.string.slice(start, stream.pos);
    return state.arg;
  }

  // Inside [ ... ] optional arguments.
  if (state.option) {
    if (stream.eat(']')) { state.option = false; return 'bracket'; }
    if (stream.peek() === '\\') {
      stream.next();
      if (!stream.match(/^[a-zA-Z@]+/)) stream.next();
      return 'macroName';
    }
    if (stream.match(/^[a-zA-Z][\w]*/)) return 'texOption'; // words like a4paper stay whole
    if (stream.match(/^-?\d+(\.\d+)?/)) return 'number';
    if (stream.eat('{') || stream.eat('}')) return 'bracket';
    if (!stream.match(/^[^\]\\0-9{}a-zA-Z-]+/)) stream.next();
    return 'texOption';
  }

  const ch = stream.peek();

  if (ch === '%') { stream.skipToEnd(); return 'comment'; }

  if (ch === '\\') {
    stream.next();
    const word = stream.match(/^[a-zA-Z@]+\*?/);
    if (!word) {
      const sym = stream.next();
      if (sym === '(' ) { state.math = 'paren'; return 'texMath'; }
      if (sym === '[' ) { state.math = 'bracket'; return 'texMath'; }
      if ((sym === ')' && state.math === 'paren') || (sym === ']' && state.math === 'bracket')) {
        state.math = null;
        return 'texMath';
      }
      return state.math ? 'texMath' : 'macroName';
    }
    const name = word[0].replace(/\*$/, '');
    state.pending = null;
    state.envAction = null;
    state.literal = URL_LIKE.has(name);
    if (INLINE_VERBATIM.has(name)) state.verbatim = name;
    if (name === 'begin' || name === 'end') {
      state.envAction = name;
      state.pending = 'typeName';
    } else if (PACKAGE.has(name)) {
      state.pending = 'typeName';
    } else if (HEADING.has(name)) {
      state.pending = 'heading';
    } else if (REFERENCE.has(name)) {
      state.pending = 'labelName';
    }
    return STRUCTURE.has(name) ? 'keyword' : 'macroName';
  }

  if (ch === '{') {
    stream.next();
    if (state.pending) {
      state.arg = state.pending;
      state.argDepth = 1;
      state.argText = '';
      state.argEnv = state.envAction;
      state.pending = null;
      state.envAction = null;
    }
    return 'bracket';
  }
  if (ch === '}') { stream.next(); return 'bracket'; }

  if (ch === '[' && !state.math) {
    stream.next();
    state.option = true;
    return 'bracket';
  }

  if (ch === '$') {
    stream.next();
    if (state.math === '$$' || state.math === '$') {
      if (state.math === '$$') stream.eat('$');
      state.math = null;
    } else if (!state.math) {
      state.math = stream.eat('$') ? '$$' : '$';
    }
    return 'texMath';
  }

  if (state.math) {
    if (stream.match(/^[^\\${}%]+/)) return 'texMath';
    stream.next();
    return 'texMath';
  }

  if (ch === '&' || ch === '~') { stream.next(); return 'keyword'; }
  if (stream.match(/^\d+(\.\d+)?/)) return 'number';

  // Plain prose. A pending argument survives whitespace and * only.
  if (stream.eatSpace()) return null;
  if (stream.eat('*')) return null;
  state.pending = null;
  state.envAction = null;
  if (!stream.match(/^[^\\%{}[\]$&~0-9\s]+/)) stream.next();
  return null;
}

export const latexLanguage = StreamLanguage.define({
  name: 'latex',
  startState: startLatex,
  copyState: (s) => ({ ...s }),
  token: latexToken,
  tokenTable: { texMath, texOption, texVerbatim },
  languageData: { commentTokens: { line: '%' } },
});

// ---------------------------------------------------------------- BibTeX

function bibToken(stream, state) {
  if (state.depth === 0) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^@[a-zA-Z]+/)) { state.entry = true; return 'keyword'; }
    if (stream.eat('{') || stream.eat('(')) {
      if (state.entry) { state.depth = 1; state.key = true; }
      return 'bracket';
    }
    stream.skipToEnd(); // text outside entries is a comment in BibTeX
    return 'comment';
  }

  if (state.key) {
    if (stream.eatSpace()) return null;
    state.key = false;
    if (stream.match(/^[^,\s{}()]+/)) return 'labelName';
  }

  if (state.depth === 1) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^[a-zA-Z][\w-]*(?=\s*=)/)) return 'attributeName';
    if (stream.eat('=')) return 'operator';
    if (stream.eat(',')) return null;
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return 'string';
    if (stream.match(/^\d+/)) return 'number';
    if (stream.eat('#')) return 'operator';
    if (stream.eat('{')) { state.depth = 2; return 'bracket'; }
    if (stream.eat('}') || stream.eat(')')) { state.depth = 0; state.entry = false; return 'bracket'; }
    if (stream.match(/^[a-zA-Z]\w*/)) return 'macroName'; // string macros such as jan
    stream.next();
    return null;
  }

  // Inside a braced field value; depth >= 2.
  if (stream.eat('{')) { state.depth += 1; return 'bracket'; }
  if (stream.eat('}')) { state.depth -= 1; return 'bracket'; }
  if (stream.peek() === '\\') {
    stream.next();
    if (!stream.match(/^[a-zA-Z]+/)) stream.next();
    return 'macroName';
  }
  if (state.depth === 2 && stream.match(/^\d+(?:\s*[-–]+\s*\d+)?(?=\s*})/)) return 'number';
  if (!stream.match(/^[^{}\\]+/)) stream.next();
  return 'string';
}

export const bibtexLanguage = StreamLanguage.define({
  name: 'bibtex',
  startState: () => ({ depth: 0, entry: false, key: false }),
  copyState: (s) => ({ ...s }),
  token: bibToken,
  languageData: { commentTokens: { line: '%' } },
});

export function languageForFile(path = '') {
  return /\.bib$/i.test(path) ? bibtexLanguage : latexLanguage;
}
