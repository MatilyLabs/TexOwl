import { linter } from '@codemirror/lint';

const DIAGNOSTIC_SOURCE = 'TexOwl syntax';
const LITERAL_ENVIRONMENTS = new Set([
  'verbatim', 'verbatim*', 'Verbatim', 'BVerbatim', 'LVerbatim',
  'lstlisting', 'minted', 'comment', 'filecontents', 'filecontents*',
  // Common documentation environments whose contents are displayed as
  // LaTeX examples rather than executed as part of the surrounding document.
  'vquote',
]);

// Commands whose first argument is a URL or a path: % # & _ ~ are ordinary
// characters there.
const URL_COMMAND = /^\\(url|path|nolinkurl|href)(?![A-Za-z@])\s*(?:\[[^\]\n]*\])?\s*\{/;
// hyperref reads the URL of these with "\" still an escape, so that "\}" is
// a brace in the URL. \path and the url package's \url take "\" as a plain
// character: \path{C:\dir\} ends at its brace.
const ESCAPES_IN_URL = new Set(['href', 'nolinkurl']);

// Commands whose text is literal, between two delimiters: \verb|...|,
// \lstinline|...| (listings), \mintinline{python}|...| (minted) and the
// \url|...| and \path|...| of the url package. A "%" or a "{" means nothing
// in it. \path is also a TikZ command, which is never followed directly by
// one of the characters allowed here.
const DELIMITED_COMMAND = [
  /^\\(verb)\*?([^\sA-Za-z])/,
  /^\\(lstinline)(?![A-Za-z@])(?:\[[^\]\n]*\])?([^\sA-Za-z[])/,
  /^\\(mintinline)(?![A-Za-z@])(?:\[[^\]\n]*\])?\{[^{}\n]*\}([^\sA-Za-z[])/,
  /^\\(url|path)(?![A-Za-z@])([^\sA-Za-z{[(<;\\])/,
];

// End of the {argument} that opens at open, or -1 when it is not closed
// within the paragraph (the usual brace check then reports it).
function endOfLiteralArgument(source, open, escapes) {
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    const char = source[index];
    if (char === '\\' && escapes) index++;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index + 1;
    else if (char === '\n' && /^[ \t]*\n/.test(source.slice(index + 1, index + 80))) return -1;
  }
  return -1;
}

// Where the paragraph that holds index ends: at the next blank line.
function endOfParagraph(source, index) {
  const blank = /\n[ \t]*\n/g;
  blank.lastIndex = index;
  return blank.exec(source)?.index ?? source.length;
}

/**
 * The literal text of the command at index, if it is one that reads its
 * argument as written: { end } where scanning goes on after it, with
 * `unclosed` naming the delimiter when the text is not closed. Null when
 * the command is to be read as ordinary LaTeX.
 */
function literalTextAt(source, index) {
  const ahead = source.slice(index, index + 200);
  const url = URL_COMMAND.exec(ahead);
  if (url) {
    const end = endOfLiteralArgument(source, index + url[0].length - 1, ESCAPES_IN_URL.has(url[1]));
    return end > 0 ? { end } : null;
  }

  let found = null;
  for (const pattern of DELIMITED_COMMAND) {
    found = pattern.exec(ahead);
    if (found) break;
  }
  if (!found) return null;
  const [command, name, delimiter] = found;
  const start = index + command.length; // first character of the literal text
  // minted reads \mintinline{python}{...} up to the matching brace.
  if (name === 'mintinline' && delimiter === '{') {
    const end = endOfLiteralArgument(source, start - 1, false);
    return end > 0 ? { end } : null;
  }
  // listings ends \lstinline{...} at the first "}", whatever is in between.
  const closer = name === 'lstinline' && delimiter === '{' ? '}' : delimiter;
  // Only minted lets the text run on to the next line.
  const newline = source.indexOf('\n', start);
  const boundary = name === 'mintinline' ? endOfParagraph(source, start) : newline < 0 ? source.length : newline;
  const closing = source.indexOf(closer, start);
  if (closing >= 0 && closing < boundary) return { end: closing + 1 };
  // An unclosed \url or \path is left to the ordinary checks.
  if (name === 'url' || name === 'path') return null;
  return { end: boundary, unclosed: `Unclosed \\${name} delimiter "${delimiter}".` };
}

function isEscaped(source, index) {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor--) slashes++;
  return slashes % 2 === 1;
}

function marker(index, sourceLength) {
  return {
    from: Math.max(0, Math.min(index, sourceLength)),
    to: Math.max(0, Math.min(index + 1, sourceLength)),
  };
}

function problem(index, sourceLength, message, severity = 'error') {
  return {
    ...marker(index, sourceLength),
    severity,
    message,
    source: DIAGNOSTIC_SOURCE,
  };
}

function environmentCommandAt(source, index) {
  const match = /^\\(begin|end)\s*\{([^{}\r\n]+)\}/.exec(source.slice(index));
  if (!match) return null;
  return {
    command: match[1],
    name: match[2].trim(),
    end: index + match[0].length,
  };
}

function mathDelimiterAt(source, index) {
  if (source.startsWith('\\(', index)) return { kind: '\\(', closing: false, length: 2 };
  if (source.startsWith('\\)', index)) return { kind: '\\(', closing: true, length: 2 };
  if (source.startsWith('\\[', index)) return { kind: '\\[', closing: false, length: 2 };
  if (source.startsWith('\\]', index)) return { kind: '\\[', closing: true, length: 2 };
  return null;
}

/**
 * Conservative, deterministic LaTeX checks for mistakes TeX may recover from.
 * Comments, escaped delimiters, \verb, and literal environments are ignored.
 */
export function scanLatexDiagnostics(source) {
  const diagnostics = [];
  const braces = [];
  const environments = [];
  const math = [];
  const length = source.length;

  let index = 0;
  while (index < length) {
    const char = source[index];

    if (char === '%' && !isEscaped(source, index)) {
      const newline = source.indexOf('\n', index + 1);
      index = newline < 0 ? length : newline + 1;
      continue;
    }

    if (char === '\\' && !isEscaped(source, index)) {
      const literal = literalTextAt(source, index);
      if (literal) {
        if (literal.unclosed) diagnostics.push(problem(index, length, literal.unclosed));
        index = literal.end;
        continue;
      }

      const environment = environmentCommandAt(source, index);
      if (environment) {
        if (environment.command === 'begin') {
          if (LITERAL_ENVIRONMENTS.has(environment.name)) {
            const closingText = `\\end{${environment.name}}`;
            const closing = source.indexOf(closingText, environment.end);
            if (closing < 0) {
              diagnostics.push(problem(
                index,
                length,
                `Environment "${environment.name}" is not closed with \\end{${environment.name}}.`,
              ));
              index = length;
            } else {
              index = closing + closingText.length;
            }
            continue;
          }
          environments.push({ name: environment.name, index });
        } else {
          const open = environments.at(-1);
          if (!open) {
            diagnostics.push(problem(index, length, `Unexpected \\end{${environment.name}} without a matching \\begin.`));
          } else if (open.name === environment.name) {
            environments.pop();
          } else {
            diagnostics.push(problem(
              index,
              length,
              `Mismatched environment: expected \\end{${open.name}}, found \\end{${environment.name}}.`,
            ));
          }
        }
        index = environment.end;
        continue;
      }

      const mathDelimiter = mathDelimiterAt(source, index);
      if (mathDelimiter) {
        if (!mathDelimiter.closing) {
          math.push({ kind: mathDelimiter.kind, index });
        } else {
          const open = math.at(-1);
          if (open?.kind === mathDelimiter.kind) math.pop();
          else diagnostics.push(problem(index, length, `Unexpected ${source.slice(index, index + 2)} math delimiter.`));
        }
        index += mathDelimiter.length;
        continue;
      }

      // Escaped braces/dollars and ordinary control sequences are not syntax
      // delimiters. Advance over the escape and let the next character pass.
      index += 2;
      continue;
    }

    if (char === '{') {
      braces.push(index);
      index++;
      continue;
    }
    if (char === '}') {
      if (braces.length) braces.pop();
      else diagnostics.push(problem(index, length, 'Unexpected closing brace "}".'));
      index++;
      continue;
    }

    if (char === '$' && !isEscaped(source, index)) {
      const display = source[index + 1] === '$';
      const kind = display ? '$$' : '$';
      const open = math.at(-1);
      if (open?.kind === kind) math.pop();
      else math.push({ kind, index });
      index += display ? 2 : 1;
      continue;
    }

    index++;
  }

  for (const opening of braces) {
    diagnostics.push(problem(opening, length, 'Unclosed opening brace "{". Add the matching "}".'));
  }
  for (const environment of environments) {
    diagnostics.push(problem(
      environment.index,
      length,
      `Environment "${environment.name}" is not closed with \\end{${environment.name}}.`,
    ));
  }
  for (const delimiter of math) {
    const expected = delimiter.kind === '\\(' ? '\\)'
      : delimiter.kind === '\\[' ? '\\]'
        : delimiter.kind;
    diagnostics.push(problem(
      delimiter.index,
      length,
      `Unclosed math delimiter ${delimiter.kind}. Add ${expected}.`,
    ));
  }

  return diagnostics.sort((left, right) => left.from - right.from);
}

export const latexSyntaxLinter = linter(
  (view) => scanLatexDiagnostics(view.state.doc.toString()),
  { delay: 350 },
);
