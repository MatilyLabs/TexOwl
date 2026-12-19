import test from 'node:test';
import assert from 'node:assert/strict';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import {
  COMMANDS, ENVIRONMENTS, PACKAGES, PACKAGE_DETAILS, DOCUMENT_CLASSES,
  BEAMER_THEMES, BIBLIOGRAPHY_STYLES, COLOR_NAMES,
} from '../../shared/latexCommands.js';
import { BASE_COMMANDS } from '../../shared/latex/commands-base.js';
import { argumentsToSnippet } from '../../shared/latex/define.js';
import { createLatexCompletionSource } from '../src/components/Editor/extensions/latexAutocomplete.js';

const EMPTY = { labels: [], citations: [], commands: [], environments: [], files: {} };

function complete(text, index = EMPTY, explicit = false) {
  const state = EditorState.create({ doc: text, selection: { anchor: text.length } });
  const context = new CompletionContext(state, text.length, explicit);
  return { state, result: createLatexCompletionSource(() => index)(context) };
}

function labelsFor(text, index) {
  const { result } = complete(text, index);
  return result ? result.options.map((option) => option.label) : [];
}

// Approximates CodeMirror's ordering for options that start with the typed
// text: an exact match scores 0, a longer one -100, then the boost is added
// and ties fall back to alphabetical order.
function rankedPrefixMatches(text, index) {
  const { result } = complete(text, index);
  const score = (option) => (option.label === text ? 0 : -100) + (option.boost || 0);
  return result.options
    .filter((option) => option.label.startsWith(text))
    .sort((a, b) => score(b) - score(a) || a.label.localeCompare(b.label))
    .map((option) => option.label);
}

function applyOption(state, result, label) {
  const option = result.options.find((item) => item.label === label);
  assert.ok(option, `missing completion ${label}`);
  let current = state;
  const editor = {
    get state() { return current; },
    dispatch(spec) { current = current.update(spec).state; },
  };
  if (typeof option.apply === 'function') {
    option.apply(editor, option, result.from, state.selection.main.head);
  } else {
    current = current.update({
      changes: { from: result.from, to: state.selection.main.head, insert: option.apply || option.label },
    }).state;
  }
  return current;
}

function balanced(text, open, close) {
  let depth = 0;
  for (const char of text) {
    if (char === open) depth += 1;
    if (char === close) depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

function duplicates(values) {
  const seen = new Set();
  return values.filter((value) => (seen.has(value) ? true : (seen.add(value), false)));
}

test('command list has a sensible size and shape', () => {
  assert.ok(COMMANDS.length >= 700 && COMMANDS.length <= 1300, `commands: ${COMMANDS.length}`);
  for (const command of COMMANDS) {
    assert.match(command.label, /^\\[A-Za-z@]+\*?$/, `bad label ${command.label}`);
    assert.ok(typeof command.detail === 'string' && command.detail.trim().length > 0, `empty detail ${command.label}`);
  }
});

test('command labels are unique', () => {
  assert.deepEqual(duplicates(COMMANDS.map((command) => command.label)), []);
});

test('snippets start with their own command and have balanced brackets', () => {
  for (const command of COMMANDS) {
    if (command.snippet === undefined) continue;
    assert.ok(command.snippet.startsWith(command.label), `snippet of ${command.label}: ${command.snippet}`);
    const next = command.snippet[command.label.length];
    assert.ok(next === undefined || !/[A-Za-z@]/.test(next), `snippet of ${command.label} runs into a longer name`);
    assert.ok(balanced(command.snippet, '{', '}'), `unbalanced braces in ${command.label}`);
    assert.ok(balanced(command.snippet, '[', ']'), `unbalanced brackets in ${command.label}`);
  }
});

test('every snippet expands to text without leftover template syntax', () => {
  for (const command of COMMANDS) {
    if (!command.snippet) continue;
    const typed = command.label;
    const { state, result } = complete(typed);
    const done = applyOption(state, result, command.label);
    const text = done.doc.toString();
    assert.ok(text.startsWith(command.label), `${command.label} expands to ${text}`);
    assert.equal(text.includes('${'), false, `${command.label} left a template field: ${text}`);
  }
});

test('the original commands are unchanged', () => {
  for (const original of BASE_COMMANDS) {
    const current = COMMANDS.find((command) => command.label === original.label);
    assert.deepEqual(current, original);
  }
  assert.equal(BASE_COMMANDS.length, 55);
});

test('argument groups become snippet fields', () => {
  assert.equal(argumentsToSnippet('{numerator}{denominator}'), '{${numerator}}{${denominator}}');
  assert.equal(argumentsToSnippet('[opt]{text}'), '[${opt}]{${text}}');
  assert.equal(argumentsToSnippet('<overlay>{text}'), '<${overlay}>{${text}}');
  assert.equal(argumentsToSnippet('{{figures/}}'), '{{${figures/}}}');
});

test('environment list is unique and complete', () => {
  assert.ok(ENVIRONMENTS.length >= 120 && ENVIRONMENTS.length <= 220, `environments: ${ENVIRONMENTS.length}`);
  assert.deepEqual(duplicates(ENVIRONMENTS.map((environment) => environment.label)), []);
  for (const environment of ENVIRONMENTS) {
    assert.match(environment.label, /^[A-Za-z]+\*?$/);
    assert.ok(environment.detail.trim().length > 0, `empty detail ${environment.label}`);
  }
  for (const name of ['document', 'figure', 'align', 'flushright', 'gather*', 'bmatrix', 'wrapfigure',
    'sidewaystable', 'longtable', 'tabularx', 'tabular*', 'tabulary', 'array', 'subfigure', 'subtable',
    'lstlisting', 'minted', 'frame', 'columns', 'column', 'block', 'alertblock', 'exampleblock',
    'tikzpicture', 'axis', 'algorithm', 'algorithmic', 'verse', 'titlepage', 'thebibliography',
    'appendices', 'tcolorbox', 'multicols', 'landscape', 'spacing', 'subequations', 'alignat', 'flalign']) {
    assert.ok(ENVIRONMENTS.some((environment) => environment.label === name), `missing environment ${name}`);
  }
});

test('environments with arguments get a template with their argument', () => {
  const { state, result } = complete('\\begin{tabularx');
  const text = applyOption(state, result, 'tabularx').doc.toString();
  assert.match(text, /^\\begin\{tabularx\}\{width\}\{columns\}/);
  assert.match(text, /\\end\{tabularx\}$/);

  const frame = complete('\\begin{minte');
  assert.match(applyOption(frame.state, frame.result, 'minted').doc.toString(), /^\\begin\{minted\}\{language\}/);
});

test('package and argument lists are unique and described', () => {
  assert.ok(PACKAGES.length >= 150 && PACKAGES.length <= 300, `packages: ${PACKAGES.length}`);
  assert.deepEqual(duplicates(PACKAGES), []);
  for (const name of PACKAGES) {
    assert.ok(PACKAGE_DETAILS[name]?.trim(), `no detail for package ${name}`);
  }
  for (const original of ['amsmath', 'graphicx', 'hyperref', 'siunitx', 'fancyhdr']) {
    assert.ok(PACKAGES.includes(original));
  }
  for (const list of [DOCUMENT_CLASSES, BEAMER_THEMES, BIBLIOGRAPHY_STYLES, COLOR_NAMES]) {
    assert.deepEqual(duplicates(list.map((item) => item.name)), []);
    for (const item of list) assert.ok(item.detail?.trim(), `no detail for ${item.name}`);
  }
});

test('commands are offered for their prefixes', () => {
  const expected = {
    '\\newp': '\\newpage',
    '\\clearp': '\\clearpage',
    '\\vsp': '\\vspace',
    '\\alph': '\\alpha',
    '\\fra': '\\frac',
    '\\textcol': '\\textcolor',
    '\\SI': '\\SI',
    '\\framet': '\\frametitle',
    '\\section*': '\\section*',
    '\\multicol': '\\multicolumn',
    '\\mathb': '\\mathbb',
  };
  for (const [typed, label] of Object.entries(expected)) {
    assert.ok(labelsFor(typed).includes(label), `${label} not offered for ${typed}`);
  }
});

test('a backslash before a star does not open the command list', () => {
  assert.equal(complete('a \\\\*').result, null);
});

test('common commands rank first for their prefix', () => {
  assert.equal(rankedPrefixMatches('\\newp')[0], '\\newpage');
  assert.equal(rankedPrefixMatches('\\beg')[0], '\\begin');
  assert.equal(rankedPrefixMatches('\\sec')[0], '\\section');
  assert.equal(rankedPrefixMatches('\\inc')[0], '\\includegraphics');
  assert.equal(rankedPrefixMatches('\\it')[0], '\\item');
  assert.equal(rankedPrefixMatches('\\textc')[0], '\\textcolor');
});

test('project commands still rank above built-in ones', () => {
  const index = { ...EMPTY, commands: [{ name: '\\sectionlike', file: 'preamble.tex' }] };
  const ranked = rankedPrefixMatches('\\sec', index);
  assert.equal(ranked[0], '\\sectionlike');
  assert.equal(ranked[1], '\\section');
});

test('accepting \\begin keeps working', () => {
  const { state, result } = complete('\\beg');
  const done = applyOption(state, result, '\\begin');
  assert.match(done.doc.toString(), /^\\begin\{environment\}\n\s*\n\\end\{environment\}$/);
  const selected = done.sliceDoc(done.selection.main.from, done.selection.main.to);
  assert.equal(selected, 'environment');
});

test('accepting a snippet selects its first field', () => {
  const { state, result } = complete('\\frac');
  const done = applyOption(state, result, '\\frac');
  assert.equal(done.sliceDoc(done.selection.main.from, done.selection.main.to), '');
  const multicolumn = complete('\\multicolumn');
  const text = applyOption(multicolumn.state, multicolumn.result, '\\multicolumn');
  assert.equal(text.sliceDoc(text.selection.main.from, text.selection.main.to), 'columns');
});

test('argument contexts offer classes, themes, styles and colours', () => {
  assert.ok(labelsFor('\\documentclass{').includes('article'));
  assert.ok(labelsFor('\\documentclass[12pt]{').includes('IEEEtran'));
  assert.ok(labelsFor('\\usetheme{').includes('Madrid'));
  assert.ok(labelsFor('\\bibliographystyle{').includes('plainnat'));
  assert.ok(labelsFor('\\pagestyle{').includes('fancy'));
  assert.ok(labelsFor('\\pagenumbering{').includes('roman'));
  assert.ok(labelsFor('\\textcolor{').includes('red'));
  assert.ok(labelsFor('\\usetikzlibrary{').includes('arrows.meta'));
  assert.ok(labelsFor('\\usepackage{graph').includes('graphicx'));
});

test('package completions carry a description', () => {
  const { result } = complete('\\usepackage{siun');
  const option = result.options.find((item) => item.label === 'siunitx');
  assert.equal(option.detail, 'Numbers and units');
});

test('prose does no completion work', () => {
  assert.equal(complete('Some ordinary prose here').result, null);
  assert.equal(complete('Some ordinary prose here', EMPTY, true).result, null);
});
