import { pickedCompletion, snippetCompletion } from '@codemirror/autocomplete';
import {
  COMMANDS, ENVIRONMENTS, PACKAGES, PACKAGE_DETAILS, COMMON_PACKAGES,
  COMMON_COMMANDS, COMMON_COMMAND_BOOSTS, COMMON_ENVIRONMENTS, DEMOTED_COMMANDS,
  DOCUMENT_CLASSES, BEAMER_THEMES, BEAMER_COLOR_THEMES, BIBLIOGRAPHY_STYLES,
  PAGE_STYLES, PAGE_NUMBERINGS, COLOR_NAMES, TIKZ_LIBRARIES,
} from '../../../../../shared/latexCommands.js';

// Ranking: project definitions use boost 15 and always come first. The most
// used built-in names get a smaller boost, so they beat rare names that share
// the typed prefix. CodeMirror adds the boost to its own match score.
const PROJECT_BOOST = 15;
const COMMON_ENVIRONMENT_BOOST = 5;
const COMMON_PACKAGE_BOOST = 5;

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
  'figure*': 'figure*}[htbp]\n\t\\centering\n\t\\includegraphics[width=0.8\\linewidth]{${image}}\n\t\\caption{${caption}}\n\t\\label{fig:${label}}\n\\end{figure*}',
  'table*': 'table*}[htbp]\n\t\\centering\n\t\\begin{tabular}{${columns}}\n\t\t${}\n\t\\end{tabular}\n\t\\caption{${caption}}\n\t\\label{tab:${label}}\n\\end{table*}',
  'tabular*': 'tabular*}{${width}}{${columns}}\n\t${}\n\\end{tabular*}',
  tabularx: 'tabularx}{${width}}{${columns}}\n\t${}\n\\end{tabularx}',
  tabulary: 'tabulary}{${width}}{${columns}}\n\t${}\n\\end{tabulary}',
  longtable: 'longtable}{${columns}}\n\t${}\n\\end{longtable}',
  array: 'array}{${columns}}\n\t${}\n\\end{array}',
  alignat: 'alignat}{${columns}}\n\t${}\n\\end{alignat}',
  'alignat*': 'alignat*}{${columns}}\n\t${}\n\\end{alignat*}',
  alignedat: 'alignedat}{${columns}}\n\t${}\n\\end{alignedat}',
  subfigure: 'subfigure}{${width}}\n\t\\centering\n\t\\includegraphics[width=\\linewidth]{${image}}\n\t\\caption{${caption}}\n\t\\label{fig:${label}}\n\\end{subfigure}',
  subtable: 'subtable}{${width}}\n\t\\centering\n\t${}\n\t\\caption{${caption}}\n\t\\label{tab:${label}}\n\\end{subtable}',
  wrapfigure: 'wrapfigure}{${r}}{${width}}\n\t\\centering\n\t\\includegraphics[width=\\linewidth]{${image}}\n\t\\caption{${caption}}\n\\end{wrapfigure}',
  wraptable: 'wraptable}{${r}}{${width}}\n\t\\centering\n\t${}\n\t\\caption{${caption}}\n\\end{wraptable}',
  sidewaysfigure: 'sidewaysfigure}\n\t\\centering\n\t\\includegraphics[width=0.8\\linewidth]{${image}}\n\t\\caption{${caption}}\n\t\\label{fig:${label}}\n\\end{sidewaysfigure}',
  sidewaystable: 'sidewaystable}\n\t\\centering\n\t${}\n\t\\caption{${caption}}\n\t\\label{tab:${label}}\n\\end{sidewaystable}',
  algorithm: 'algorithm}[htbp]\n\t\\caption{${caption}}\n\t\\label{alg:${label}}\n\t${}\n\\end{algorithm}',
  thebibliography: 'thebibliography}{${widest label}}\n\t\\bibitem{${key}} ${}\n\\end{thebibliography}',
  list: 'list}{${label}}{${settings}}\n\t\\item ${}\n\\end{list}',
  columns: 'columns}\n\t\\column{${width}}\n\t\t${}\n\t\\column{${width}}\n\t\t${}\n\\end{columns}',
  column: 'column}{${width}}\n\t${}\n\\end{column}',
  block: 'block}{${title}}\n\t${}\n\\end{block}',
  alertblock: 'alertblock}{${title}}\n\t${}\n\\end{alertblock}',
  exampleblock: 'exampleblock}{${title}}\n\t${}\n\\end{exampleblock}',
  minted: 'minted}{${language}}\n${}\n\\end{minted}',
  multicols: 'multicols}{${columns}}\n\t${}\n\\end{multicols}',
  'multicols*': 'multicols*}{${columns}}\n\t${}\n\\end{multicols*}',
  otherlanguage: 'otherlanguage}{${language}}\n\t${}\n\\end{otherlanguage}',
  spacing: 'spacing}{${factor}}\n\t${}\n\\end{spacing}',
  adjustwidth: 'adjustwidth}{${left}}{${right}}\n\t${}\n\\end{adjustwidth}',
  adjustbox: 'adjustbox}{${options}}\n\t${}\n\\end{adjustbox}',
  lrbox: 'lrbox}{${box}}\n\t${}\n\\end{lrbox}',
  filecontents: 'filecontents}{${file name}}\n${}\n\\end{filecontents}',
  letter: 'letter}{${recipient}}\n\t\\opening{${Dear Sir or Madam,}}\n\t${}\n\t\\closing{${Yours sincerely,}}\n\\end{letter}',
  axis: 'axis}[\n\t\txlabel={${x}},\n\t\tylabel={${y}},\n]\n\t\\addplot coordinates {${}};\n\\end{axis}',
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

const COMMON_ENVIRONMENT_SET = new Set(COMMON_ENVIRONMENTS);

/** Project options first; built-in options with the same label are dropped. */
function mergeOptions(custom, builtIn) {
  if (!custom.length) return builtIn;
  const taken = new Set(custom.map((option) => option.label));
  return [...custom, ...builtIn.filter((option) => !taken.has(option.label))];
}

function environmentTemplate(name) {
  return ENVIRONMENT_TEMPLATES[name] || `${name}}\n\t\${}\n\\end{${name}}`;
}

function environmentOption(environment, custom = false) {
  const name = environment.label || environment.name;
  const boost = custom ? PROJECT_BOOST : (COMMON_ENVIRONMENT_SET.has(name) ? COMMON_ENVIRONMENT_BOOST : 0);
  const option = snippetCompletion(environmentTemplate(name), {
    label: name,
    detail: custom ? `project environment · ${environment.file}` : environment.detail,
    type: 'keyword',
    ...(boost ? { boost } : {}),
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

// Built once at load, not per keystroke.
const BUILT_IN_ENVIRONMENT_OPTIONS = ENVIRONMENTS.map((environment) => environmentOption(environment));
const BUILT_IN_ENVIRONMENT_NAMES = ENVIRONMENTS.map(({ label, detail }) => ({ name: label, detail }));

function environmentCompletions(context, data, code, lineFrom) {
  const match = /\\(begin|end)\{([A-Za-z*@-]*)$/.exec(code);
  if (!match) return null;
  const from = lineFrom + match.index + match[0].lastIndexOf('{') + 1;

  if (match[1] === 'begin') {
    const custom = data.environments.map((environment) => environmentOption(environment, true));
    return {
      from,
      options: mergeOptions(custom, BUILT_IN_ENVIRONMENT_OPTIONS),
      validFor: /^[A-Za-z*@-]*$/,
    };
  }

  const open = openEnvironmentNames(context.state.doc.toString(), context.pos);
  const allNames = uniqueBy([
    ...open.map((name) => ({ name, open: true })),
    ...data.environments,
    ...BUILT_IN_ENVIRONMENT_NAMES,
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
  { pattern: /\\(?:cite|citep|citet|parencite|textcite|autocite|smartcite|footcite|fullcite|supercite|citetitle|citealp|citealt|citeauthor|citeyear|citeyearpar|citenum|Citep|Citet|nocite)\*?(?:\[[^\]]*\]){0,2}\{([^{}]*)$/, kind: 'citations' },
  { pattern: /\\(?:ref|pageref|eqref|autoref|cref|Cref|nameref|vref|vpageref|cpageref|labelcref|namecref|autopageref|subref)\*?\{([^{}]*)$/, kind: 'labels' },
  { pattern: /\\(?:input|include|subfile)\{([^{}]*)$/, kind: 'tex' },
  { pattern: /\\includegraphics(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'graphics' },
  { pattern: /\\(?:bibliography|addbibresource)\{([^{}]*)$/, kind: 'bibliography' },
  { pattern: /\\usepackage(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'packages' },
  { pattern: /\\documentclass(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'classes' },
  { pattern: /\\usetheme(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'beamerThemes' },
  { pattern: /\\usecolortheme(?:\[[^\]]*\])?\{([^{}]*)$/, kind: 'beamerColorThemes' },
  { pattern: /\\bibliographystyle\{([^{}]*)$/, kind: 'bibliographyStyles' },
  { pattern: /\\(?:pagestyle|thispagestyle)\{([^{}]*)$/, kind: 'pageStyles' },
  { pattern: /\\pagenumbering\{([^{}]*)$/, kind: 'pageNumberings' },
  { pattern: /\\(?:color|textcolor|colorbox|pagecolor|fcolorbox)\{([^{}]*)$/, kind: 'colors' },
  { pattern: /\\usetikzlibrary\{([^{}]*)$/, kind: 'tikzLibraries' },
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

function namedOptions(list, type, detailOf, boostNames) {
  return list.map((item) => {
    const name = item.name ?? item;
    const option = { label: name, detail: detailOf(item), type, apply: argumentApply(name) };
    if (boostNames?.has(name)) option.boost = COMMON_PACKAGE_BOOST;
    return option;
  });
}

// Fixed value lists, built once at load.
const COMMON_PACKAGE_SET = new Set(COMMON_PACKAGES);
const STATIC_ARGUMENT_OPTIONS = {
  packages: namedOptions(PACKAGES, 'namespace', (name) => PACKAGE_DETAILS[name] || 'LaTeX package', COMMON_PACKAGE_SET),
  classes: namedOptions(DOCUMENT_CLASSES, 'class', (item) => item.detail,
    new Set(['article', 'report', 'book', 'beamer', 'letter', 'amsart', 'IEEEtran', 'scrartcl', 'memoir'])),
  beamerThemes: namedOptions(BEAMER_THEMES, 'constant', (item) => item.detail),
  beamerColorThemes: namedOptions(BEAMER_COLOR_THEMES, 'constant', (item) => item.detail),
  bibliographyStyles: namedOptions(BIBLIOGRAPHY_STYLES, 'constant', (item) => item.detail),
  pageStyles: namedOptions(PAGE_STYLES, 'constant', (item) => item.detail),
  pageNumberings: namedOptions(PAGE_NUMBERINGS, 'constant', (item) => item.detail),
  colors: namedOptions(COLOR_NAMES, 'constant', (item) => item.detail),
  tikzLibraries: namedOptions(TIKZ_LIBRARIES, 'constant', (item) => item.detail),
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
    } else if (STATIC_ARGUMENT_OPTIONS[descriptor.kind]) {
      options = STATIC_ARGUMENT_OPTIONS[descriptor.kind];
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

// A command name, optionally with the star of a starred form (\section*).
// The star only counts after a letter, so "\\*" is not treated as a command.
const COMMAND_WORD = /\\(?:[A-Za-z@]+\*?)?$/;
const COMMAND_WORD_VALID = /^\\(?:[A-Za-z@]+\*?)?$/;

const COMMAND_BOOSTS = new Map();
COMMON_COMMANDS.forEach((tier, index) => {
  for (const label of tier) {
    if (!COMMAND_BOOSTS.has(label)) COMMAND_BOOSTS.set(label, COMMON_COMMAND_BOOSTS[index]);
  }
});

// Built once at load; commandCompletions only reads this array.
const BUILT_IN_COMMAND_OPTIONS = COMMANDS.map((command) => {
  const info = { label: command.label, detail: command.detail, type: 'function' };
  const boost = COMMAND_BOOSTS.get(command.label) ?? DEMOTED_COMMANDS[command.label];
  if (boost) info.boost = boost;
  return command.snippet ? snippetCompletion(command.snippet, info) : info;
});

function commandCompletions(context, data) {
  const word = context.matchBefore(COMMAND_WORD);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  const custom = data.commands.map((command) => ({
    label: command.name,
    detail: `project command · ${command.file}`,
    type: 'function',
    apply: command.name,
    boost: PROJECT_BOOST,
  }));
  return {
    from: word.from,
    options: mergeOptions(custom, BUILT_IN_COMMAND_OPTIONS),
    validFor: COMMAND_WORD_VALID,
  };
}

/** Create one stable CodeMirror completion source backed by a mutable index ref. */
export function createLatexCompletionSource(getProjectIndex = () => EMPTY_INDEX) {
  return (context) => {
    const { line, prefix, code } = currentLinePrefix(context);
    if (code.length !== prefix.length) return null;

    // Fast path: every LaTeX context needs a backslash, so ordinary prose
    // returns here without running any pattern, scanning the active document
    // or touching project data. Dynamic options are built only inside a known
    // LaTeX context.
    if (!code.includes('\\')) return null;
    if (/\\(?:begin|end)\{[A-Za-z*@-]*$/.test(code)) {
      return environmentCompletions(context, projectData(getProjectIndex, context), code, line.from);
    }
    if (ARGUMENT_CONTEXTS.some(({ pattern }) => pattern.test(code))) {
      return argumentCompletions(code, line.from, projectData(getProjectIndex, context));
    }
    if (!context.matchBefore(COMMAND_WORD)) return null;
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
