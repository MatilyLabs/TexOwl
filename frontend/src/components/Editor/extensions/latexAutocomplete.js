import { pickedCompletion, snippetCompletion } from '@codemirror/autocomplete';
import { COMMANDS, ENVIRONMENTS, PACKAGES } from '../../../../../shared/latexCommands.js';

const EMPTY_INDEX = Object.freeze({
  labels: [], citations: [], commands: [], environments: [],
  files: { tex: [], graphics: [], bibliography: [] },
});

const ENVIRONMENT_TEMPLATES = {
  figure: 'figure}[htbp]\n\t\\centering\n\t\\includegraphics[width=0.8\\linewidth]{${image}}\n\t\\caption{${caption}}\n\t\\label{fig:${label}}\n\\end{figure}',
  table: 'table}[htbp]\n\t\\centering\n\t\\begin{tabular}{${columns}}\n\t\t${}\n\t\\end{tabular}\n\t\\caption{${caption}}\n\t\\label{tab:${label}}\n\\end{table}',
  tabular: 'tabular}{${columns}}\n\t${}\n\\end{tabular}',
  itemize: 'itemize}\n\t\\item ${}\n\\end{itemize}',
  enumerate: 'enumerate}\n\t\\item ${}\n\\end{enumerate}',
  description: 'description}\n\t\\item[${term}] ${description}\n\\end{description}',
  frame: 'frame}{${title}}\n\t${}\n\\end{frame}',
  minipage: 'minipage}{${0.9\\linewidth}}\n\t${}\n\\end{minipage}',
};

function isEscaped(text, index) {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor--) slashes += 1;
  return slashes % 2 === 1;
}

function stripLineComment(line) {
  for (let index = 0; index < line.length; index++) {
    if (line[index] === '%' && !isEscaped(line, index)) return line.slice(0, index);
  }
  return line;
}

function currentLinePrefix(context) {
  const line = context.state.doc.lineAt(context.pos);
  const prefix = context.state.sliceDoc(line.from, context.pos);
  return { line, prefix, code: stripLineComment(prefix) };
}

function uniqueBy(items, keyOf) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function scanActiveSymbols(source, activeFile = 'Current file') {
  const text = source.replace(/(^|[^\\])%.*$/gm, '$1');
  const result = { labels: [], commands: [], environments: [] };
  let match;
  const collect = (regex, target, group = 1) => {
    while ((match = regex.exec(text))) target.push({ name: match[group].trim(), file: activeFile });
  };
  collect(/\\label\s*\{([^{}\r\n]+)\}/g, result.labels);
  collect(/\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator)\*?\s*\{?\s*(\\[A-Za-z@]+)\s*\}?/g, result.commands);
  collect(/\\(?:newenvironment|renewenvironment|provideenvironment|newtheorem)\*?\s*\{([^{}\r\n]+)\}/g, result.environments);
  return result;
}

function projectData(getProjectIndex, context) {
  const index = getProjectIndex?.() || EMPTY_INDEX;
  const active = scanActiveSymbols(context.state.doc.toString(), index.activeFile || 'Current file');
  return {
    ...EMPTY_INDEX,
    ...index,
    labels: uniqueBy([...active.labels, ...(index.labels || [])], (item) => item.name),
    commands: uniqueBy([...active.commands, ...(index.commands || [])], (item) => item.name),
    environments: uniqueBy([...active.environments, ...(index.environments || [])], (item) => item.name),
    files: { ...EMPTY_INDEX.files, ...(index.files || {}) },
  };
}

function environmentTemplate(name) {
  return ENVIRONMENT_TEMPLATES[name] || `${name}}\n\t\${}\n\\end{${name}}`;
}

function environmentOption(environment, custom = false) {
  const name = environment.label || environment.name;
  const option = snippetCompletion(environmentTemplate(name), {
    label: name,
    detail: custom ? `project environment · ${environment.file}` : environment.detail,
    type: 'keyword',
    boost: custom ? 15 : 0,
  });
  const applySnippet = option.apply;
  return {
    ...option,
    apply(editor, completion, from, to) {
      // closeBrackets normally places `}` just after the cursor. The block
      // snippet includes its own closing brace, so consume the auto-close at
      // insertion time without expanding the live completion/filter range.
      const insertTo = editor.state.sliceDoc(to, to + 1) === '}' ? to + 1 : to;
      applySnippet(editor, completion, from, insertTo);
    },
  };
}

function maskComments(source) {
  return source.replace(/(^|[^\\])%.*$/gm, (full, prefix) => prefix + ' '.repeat(full.length - prefix.length));
}

export function openEnvironmentNames(source, end = source.length) {
  const text = maskComments(source.slice(0, end));
  const stack = [];
  const token = /\\(begin|end)\s*\{([^{}\r\n]+)\}/g;
  let match;
  while ((match = token.exec(text))) {
    const name = match[2].trim();
    if (match[1] === 'begin') stack.push(name);
    else if (stack.at(-1) === name) stack.pop();
    else {
      const opening = stack.lastIndexOf(name);
      if (opening >= 0) stack.splice(opening, 1);
    }
  }
  return [...new Set(stack.reverse())];
}

function environmentCompletions(context, data, code, lineFrom) {
  const match = /\\(begin|end)\{([A-Za-z*@-]*)$/.exec(code);
  if (!match) return null;
  const from = lineFrom + match.index + match[0].lastIndexOf('{') + 1;

  if (match[1] === 'begin') {
    const custom = data.environments.map((environment) => environmentOption(environment, true));
    const builtIn = ENVIRONMENTS.map((environment) => environmentOption(environment));
    return {
      from,
      options: uniqueBy([...custom, ...builtIn], (item) => item.label),
      validFor: /^[A-Za-z*@-]*$/,
    };
  }

  const open = openEnvironmentNames(context.state.doc.toString(), context.pos);
  const allNames = uniqueBy([
    ...open.map((name) => ({ name, open: true })),
    ...data.environments,
    ...ENVIRONMENTS.map(({ label, detail }) => ({ name: label, detail })),
  ], (item) => item.name);
  return {
    from,
    options: allNames.map((environment) => ({
      label: environment.name,
      detail: environment.open ? 'currently open' : (environment.file || environment.detail || 'environment'),
      type: 'keyword',
      apply: environment.name,
      boost: environment.open ? 100 : 0,
    })),
    validFor: /^[A-Za-z*@-]*$/,
  };
}

const ARGUMENT_CONTEXTS = [
  { pattern: /\\(?:cite|citep|citet|parencite|textcite|autocite)\*?(?:\[[^\]]*\]){0,2}\{([^{}]*)$/, kind: 'citations' },
  { pattern: /\\(?:ref|pageref|eqref|autoref|cref|Cref)\*?\{([^{}]*)$/, kind: 'labels' },
  { pattern: /\\(?:input|include|subfile)\{([^{}]*)$/, kind: 'tex' },
  { pattern: /\\includegraphics(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'graphics' },
  { pattern: /\\(?:bibliography|addbibresource)\{([^{}]*)$/, kind: 'bibliography' },
  { pattern: /\\usepackage(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'packages' },
];

// Accepting a key, label or file name inside {...} finishes the argument:
// the cursor moves past the closing brace that closeBrackets put there.
const argumentApply = (value) => (view, completion, from, to) => {
  const skipBrace = view.state.sliceDoc(to, to + 1) === '}' ? 1 : 0;
  view.dispatch({
    changes: { from, to, insert: value },
    selection: { anchor: from + value.length + skipBrace },
    annotations: pickedCompletion.of(completion),
    userEvent: 'input.complete',
    scrollIntoView: true,
  });
};

function argumentCompletions(code, lineFrom, data) {
  for (const descriptor of ARGUMENT_CONTEXTS) {
    const match = descriptor.pattern.exec(code);
    if (!match) continue;
    const fragment = match[1];
    const lastSeparator = fragment.lastIndexOf(',');
    const typed = fragment.slice(lastSeparator + 1);
    const leadingSpace = typed.length - typed.trimStart().length;
    const from = lineFrom + match.index + match[0].length - typed.length + leadingSpace;
    let options = [];

    if (descriptor.kind === 'citations' || descriptor.kind === 'labels') {
      options = (data[descriptor.kind] || []).map((item) => ({
        label: item.name,
        detail: item.file,
        type: descriptor.kind === 'citations' ? 'variable' : 'property',
        apply: argumentApply(item.name),
      }));
    } else if (descriptor.kind === 'packages') {
      options = PACKAGES.map((name) => ({ label: name, detail: 'LaTeX package', type: 'namespace', apply: argumentApply(name) }));
    } else {
      options = (data.files?.[descriptor.kind] || []).map((file) => {
        const omitExtension = descriptor.kind === 'tex'
          || (descriptor.kind === 'bibliography' && code.includes('\\bibliography'));
        const value = omitExtension ? file.replace(/\.(?:tex|ltx|bib)$/i, '') : file;
        return { label: value, detail: file, type: 'text', apply: argumentApply(value) };
      });
    }

    return { from, options, validFor: /^[^{}\\,]*$/ };
  }
  return null;
}

function commandCompletions(context, data) {
  const word = context.matchBefore(/\\[A-Za-z@]*$/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  const builtIn = COMMANDS.map((command) => command.snippet
    ? snippetCompletion(command.snippet, {
      label: command.label, detail: command.detail, type: 'function',
    })
    : { ...command, type: 'function' });
  const custom = data.commands.map((command) => ({
    label: command.name,
    detail: `project command · ${command.file}`,
    type: 'function',
    apply: command.name,
    boost: 15,
  }));
  return {
    from: word.from,
    options: uniqueBy([...custom, ...builtIn], (item) => item.label),
    validFor: /^\\[A-Za-z@]*$/,
  };
}

/** Create one stable CodeMirror completion source backed by a mutable index ref. */
export function createLatexCompletionSource(getProjectIndex = () => EMPTY_INDEX) {
  return (context) => {
    const { line, prefix, code } = currentLinePrefix(context);
    if (code.length !== prefix.length) return null;

    // Fast path: ordinary prose never scans the active document or touches
    // project data. Build dynamic options only inside a known LaTeX context.
    if (/\\(?:begin|end)\{[A-Za-z*@-]*$/.test(code)) {
      return environmentCompletions(context, projectData(getProjectIndex, context), code, line.from);
    }
    if (ARGUMENT_CONTEXTS.some(({ pattern }) => pattern.test(code))) {
      return argumentCompletions(code, line.from, projectData(getProjectIndex, context));
    }
    if (!context.matchBefore(/\\[A-Za-z@]*$/)) return null;
    return commandCompletions(context, projectData(getProjectIndex, context));
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasMatchingEndAfter(source, from, name) {
  const text = maskComments(source.slice(from));
  const tokens = new RegExp(`\\\\(begin|end)\\s*\\{${escapeRegExp(name)}\\}`, 'g');
  let depth = 1;
  let match;
  while ((match = tokens.exec(text))) {
    depth += match[1] === 'begin' ? 1 : -1;
    if (depth === 0) return true;
  }
  return false;
}

// A line that only opens an environment, with its arguments if any:
// \begin{figure}[htbp], \begin{tabular}{ll}, \begin{minipage}[t]{0.5\linewidth}.
const LONE_BEGIN = /^(\s*)\\begin\{([A-Za-z*@-]+)\}(?:\s*\[[^\][]*\]|\s*\{(?:[^{}]|\{[^{}]*\})*\})*\s*$/;

/** Return a CodeMirror transaction spec for Enter after a lone \begin line. */
export function environmentCloseEdit(state) {
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const line = state.doc.lineAt(selection.head);
  const after = state.sliceDoc(selection.head, line.to);
  // The cursor is at the end of the line, or only the brackets the editor
  // closed by itself follow it ("\begin{figure}[h|]").
  if (!/^[\]}]*\s*$/.test(after)) return null;
  const match = LONE_BEGIN.exec(line.text);
  if (!match) return null;
  const [, indentation, name] = match;
  const source = state.doc.toString();
  if (hasMatchingEndAfter(source, line.to, name)) return null;
  const innerIndent = `${indentation}  `;
  const insert = `\n${innerIndent}\n${indentation}\\end{${name}}`;
  return {
    changes: { from: line.to, insert },
    selection: { anchor: line.to + 1 + innerIndent.length },
    scrollIntoView: true,
    userEvent: 'input',
  };
}

export function closeEnvironmentOnEnter(view) {
  const edit = environmentCloseEdit(view.state);
  if (!edit) return false;
  view.dispatch(edit);
  return true;
}
