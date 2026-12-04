import { linter } from '@codemirror/lint';

const DIAGNOSTIC_SOURCE = 'TexOwl syntax';
const LITERAL_ENVIRONMENTS = new Set([
  'verbatim', 'verbatim*', 'Verbatim', 'BVerbatim', 'LVerbatim',
  'lstlisting', 'minted', 'comment', 'filecontents', 'filecontents*',
  // Common documentation environments whose contents are displayed as
  // LaTeX examples rather than executed as part of the surrounding document.
  'vquote',
]);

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
      const verb = /^\\verb\*?([^\sA-Za-z])/.exec(source.slice(index));
      if (verb) {
        const delimiter = verb[1];
        const contentStart = index + verb[0].length;
        const lineEnd = source.indexOf('\n', contentStart);
        const boundary = lineEnd < 0 ? length : lineEnd;
        const closing = source.indexOf(delimiter, contentStart);
        if (closing < 0 || closing >= boundary) {
          diagnostics.push(problem(index, length, `Unclosed \\verb delimiter "${delimiter}".`));
          index = boundary;
        } else {
          index = closing + 1;
        }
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
