import test from 'node:test';
import assert from 'node:assert/strict';
import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import {
  createLatexCompletionSource,
  environmentCloseEdit,
  openEnvironmentNames,
} from '../src/components/Editor/extensions/latexAutocomplete.js';

const projectIndex = {
  labels: [{ name: 'sec:methods', file: 'chapters/methods.tex' }],
  citations: [{ name: 'smith2026', file: 'references.bib' }],
  commands: [{ name: '\\samplemean', file: 'preamble.tex' }],
  environments: [{ name: 'result', file: 'preamble.tex' }],
  files: {
    tex: ['main.tex', 'chapters/methods.tex'],
    graphics: ['figures/plot.png'],
    bibliography: ['references.bib'],
  },
};

function complete(text, index = projectIndex, explicit = false, cursor = text.length) {
  const state = EditorState.create({ doc: text, selection: { anchor: cursor } });
  const context = new CompletionContext(state, cursor, explicit);
  const source = createLatexCompletionSource(() => index);
  return { state, context, result: source(context) };
}

function applyCompletion(state, result, label) {
  const completion = result.options.find((option) => option.label === label);
  assert.ok(completion, `missing completion ${label}`);
  let current = state;
  const editor = {
    get state() { return current; },
    dispatch(spec) { current = current.update(spec).state; },
  };
  if (typeof completion.apply === 'function') {
    completion.apply(editor, completion, result.from, result.to ?? state.selection.main.head);
  } else {
    current = current.update({
      changes: {
        from: result.from,
        to: state.selection.main.head,
        insert: completion.apply || completion.label,
      },
    }).state;
  }
  return current;
}

test('completes begin environments with a matching end block', () => {
  const { state, result } = complete('\\begin{fig');
  assert.ok(result.options.some((option) => option.label === 'figure'));

  const completed = applyCompletion(state, result, 'figure');
  assert.match(completed.doc.toString(), /^\\begin\{figure\}\[htbp\]/);
  assert.match(completed.doc.toString(), /\\includegraphics/);
  assert.match(completed.doc.toString(), /\\end\{figure\}$/);
});

test('environment completion consumes an adjacent auto-closed brace', () => {
  const source = '\\begin{fig}';
  const { state, result } = complete(source, projectIndex, false, source.length - 1);
  const completed = applyCompletion(state, result, 'figure').doc.toString();

  assert.match(completed, /\\end\{figure\}$/);
  assert.equal(completed.endsWith('}}'), false);
});

test('ranks currently open environments in end completions', () => {
  const text = '\\begin{document}\n\\begin{figure}\n\\end{';
  const { result } = complete(text);
  const figure = result.options.find((option) => option.label === 'figure');
  const document = result.options.find((option) => option.label === 'document');

  assert.equal(figure.detail, 'currently open');
  assert.equal(document.detail, 'currently open');
  assert.equal(figure.boost, 100);
  assert.deepEqual(openEnvironmentNames(text), ['figure', 'document']);
});

test('offers project-aware citations, labels, files, graphics, packages, and commands', () => {
  const cases = [
    ['\\cite{smi', 'smith2026'],
    ['\\ref{sec:', 'sec:methods'],
    ['\\input{chap', 'chapters/methods'],
    ['\\includegraphics{fig', 'figures/plot.png'],
    ['\\usepackage{ams', 'amsmath'],
    ['\\sam', '\\samplemean'],
  ];

  for (const [source, expected] of cases) {
    const { result } = complete(source);
    assert.ok(result?.options.some((option) => option.label === expected), `${expected} not offered for ${source}`);
  }
});

test('discovers unsaved labels and custom environments in the active document', () => {
  const labelSource = '\\label{fig:fresh}\nSee \\ref{fig:';
  assert.ok(complete(labelSource).result.options.some((option) => option.label === 'fig:fresh'));

  const environmentSource = '\\newenvironment{experiment}{}{}\n\\begin{exp';
  assert.ok(complete(environmentSource).result.options.some((option) => option.label === 'experiment'));
});

test('does not activate automatic completion inside a comment', () => {
  assert.equal(complete('% try \\beg').result, null);
});

test('does not activate completion while ordinary prose is being typed', () => {
  assert.equal(complete('This is ordinary manuscript text').result, null);
});

test('Enter after a manual begin inserts an indented matching end once', () => {
  const source = '  \\begin{figure}';
  const state = EditorState.create({ doc: source, selection: { anchor: source.length } });
  const edit = environmentCloseEdit(state);
  assert.ok(edit);
  const updated = state.update(edit).state;

  assert.equal(updated.doc.toString(), '  \\begin{figure}\n    \n  \\end{figure}');
  assert.equal(updated.selection.main.head, source.length + 5);

  const alreadyClosed = `${source}\n  content\n  \\end{figure}`;
  const closedState = EditorState.create({ doc: alreadyClosed, selection: { anchor: source.length } });
  assert.equal(environmentCloseEdit(closedState), null);
});

test('Enter closes an environment that was opened with arguments', () => {
  const close = (source, cursor = source.length) => {
    const state = EditorState.create({ doc: source, selection: { anchor: cursor } });
    const edit = environmentCloseEdit(state);
    return edit ? state.update(edit).state.doc.toString() : null;
  };
  assert.equal(close('\\begin{figure}[htbp]'), '\\begin{figure}[htbp]\n  \n\\end{figure}');
  assert.equal(close('\\begin{tabular}{l|l}'), '\\begin{tabular}{l|l}\n  \n\\end{tabular}');
  assert.equal(close('\\begin{minipage}[t]{0.5\\linewidth}'), '\\begin{minipage}[t]{0.5\\linewidth}\n  \n\\end{minipage}');
  assert.equal(close('\\begin{table*}[h] '), '\\begin{table*}[h] \n  \n\\end{table*}');
  // The cursor is still inside the bracket the editor closed by itself.
  assert.equal(close('\\begin{figure}[h]', '\\begin{figure}[h'.length), '\\begin{figure}[h]\n  \n\\end{figure}');
  // Text after the opening, or text after the cursor, is left alone.
  assert.equal(close('\\begin{itemize}\\item one'), null);
  assert.equal(close('\\begin{figure}[h] text', '\\begin{figure}[h]'.length), null);
  assert.equal(close('\\begin{figure}[h]\ncontent\n\\end{figure}', '\\begin{figure}[h]'.length), null);
});
