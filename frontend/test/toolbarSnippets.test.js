/**
 * What the toolbar buttons insert. Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnippet } from '../src/components/Editor/toolbarSnippets.js';

const selected = (result) => result.insert.slice(result.selectFrom, result.selectTo);

test('nothing selected: a placeholder is inserted and selected', () => {
  const bold = buildSnippet('bold', '');
  assert.equal(bold.insert, '\\textbf{bold text}');
  assert.equal(selected(bold), 'bold text');
  assert.equal(buildSnippet('section').insert, '\\section{Section title}');
  assert.equal(buildSnippet('nonsense', 'x'), null);
});

test('one line selected: it is wrapped and stays selected', () => {
  const italic = buildSnippet('italic', 'word');
  assert.equal(italic.insert, '\\textit{word}');
  assert.equal(selected(italic), 'word');
  assert.equal(buildSnippet('list', 'only').insert, '\\begin{itemize}\n  \\item only\n\\end{itemize}');
});

test('Bold over several paragraphs wraps each one (a blank line inside \\textbf is an error)', () => {
  const bold = buildSnippet('bold', 'First paragraph\nstill first.\n\nSecond paragraph.\n\n\nThird.');
  assert.equal(bold.insert, '\\textbf{First paragraph\nstill first.}\n\n\\textbf{Second paragraph.}\n\n\n\\textbf{Third.}');
  assert.ok(!/\\textbf\{[^}]*\n\s*\n/.test(bold.insert), 'no blank line inside the braces');
  assert.equal(selected(bold), bold.insert);
});

test('white space around the selection stays outside the braces', () => {
  assert.equal(buildSnippet('italic', '  one\n\n  two\n').insert, '  \\textit{one}\n\n  \\textit{two}\n');
  assert.equal(buildSnippet('math', 'a\n \nb').insert, '$a$\n \n$b$');
});

test('Section over several lines makes the first line the title', () => {
  const section = buildSnippet('section', '\n  Results\nThe results are good.\n\nMore.');
  assert.equal(section.insert, '\n  \\section{Results}\nThe results are good.\n\nMore.');
  assert.equal(selected(section), 'Results');
});

test('List over several lines makes one item per line', () => {
  const list = buildSnippet('list', 'apples\n  pears  \n\nplums\n');
  assert.equal(list.insert, '\\begin{itemize}\n  \\item apples\n  \\item pears\n  \\item plums\n\\end{itemize}');
});

test('a selection of blank lines only gets the placeholder', () => {
  assert.equal(buildSnippet('bold', '\n\n').insert, '\\textbf{bold text}');
  assert.equal(buildSnippet('list', ' \n ').insert, '\\begin{itemize}\n  \\item List item\n\\end{itemize}');
});
