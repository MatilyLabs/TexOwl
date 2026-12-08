/**
 * The document outline (Structure tab). Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutline } from '../src/components/Layout/outline.js';

const titles = (doc) => parseOutline(doc).map((item) => [item.type, item.title]);
const lines = (...parts) => parts.join('\n');

test('headings in their usual forms', () => {
  const doc = lines(
    '\\part{A Part}',
    '\\chapter*{Intro}',
    '\\section[short]{Opt}',
    '\\section{Nested \\textbf{bold} title}',
    '% \\section{Commented Out}',
    'text 50\\% done \\section{After escaped percent}',
    '\\subparagraph{Sp}',
    '\\sectionmark{not a heading}',
    '\\subsection {Spaced}',
    '\\section{Unclosed',
  );
  assert.deepEqual(titles(doc), [
    ['part', 'A Part'], ['chapter', 'Intro'], ['section', 'Opt'], ['section', 'Nested bold title'],
    ['section', 'After escaped percent'], ['subparagraph', 'Sp'], ['subsection', 'Spaced'],
  ]);
  assert.ok(parseOutline(doc).every((item) => doc.startsWith('\\', item.index)));
});

test('titles are shown as plain text', () => {
  assert.deepEqual(titles(lines(
    '\\section{Costs 50\\% \\& more}',
    '\\section{A \\label{sec:a}}',
    '\\section{\\texorpdfstring{$E=mc^2$}{E=mc2} law}',
    "\\section{Caf\\'e}",
    '\\section[{]}]{Bracket}',
    '\\addsec{Unnumbered}',
    '\\section{Braces \\{x\\}}',
  )), [
    ['section', 'Costs 50% & more'], ['section', 'A'], ['section', '$E=mc^2$ law'], ['section', 'Cafe'],
    ['section', 'Bracket'], ['section', 'Unnumbered'], ['section', 'Braces {x}'],
  ]);
});

test('headings inside verbatim, comment and \\iffalse are not headings', () => {
  assert.deepEqual(titles(lines(
    '\\section{Real}',
    '\\begin{verbatim}\n\\section{InVerb}\n\\end{verbatim}',
    '\\begin{lstlisting}\n\\section{InListing}\n\\end{lstlisting}',
    '\\begin{comment}\n\\section{InComment}\n\\end{comment}',
    '\\iffalse\n\\section{InIffalse}\n\\fi',
    '% \\iffalse',
    '\\section{AfterCommentedIffalse}',
  )), [['section', 'Real'], ['section', 'AfterCommentedIffalse']]);
});

test('the \\else branch of \\iffalse is live', () => {
  assert.deepEqual(titles(lines(
    '\\iffalse',
    '\\section{Dead}',
    '\\else',
    '\\section{Live}',
    '\\fi',
    '\\section{After}',
  )), [['section', 'Live'], ['section', 'After']]);
});

test('conditionals nested inside \\iffalse do not end it early', () => {
  assert.deepEqual(titles(lines(
    '\\iffalse',
    '\\ifx\\a\\b \\section{Dead 1} \\else \\section{Dead 2} \\fi',
    '\\if@twoside \\section{Dead 3} \\fi',
    '\\ifthenelse{\\equal{a}{b}}{\\section{Dead 4}}{}', // takes braces, has no \fi
    '% \\fi in a comment ends nothing',
    '\\section{Dead 5}',
    '\\fi',
    '\\section{Live}',
  )), [['section', 'Live']]);
});

test('\\verb text is not a heading', () => {
  assert.deepEqual(titles(lines(
    'Write \\verb|\\section{x}| or \\verb*+\\chapter{y}+ to start one.',
    '\\section{Real} \\verb|unclosed \\section{z}',
    '\\verbatiminput{file.txt} \\section{After input}',
    '\\section{Next line}',
  )), [['section', 'Real'], ['section', 'After input'], ['section', 'Next line']]);
});

test('\\let\\ifdraft\\iffalse names a conditional and hides nothing', () => {
  assert.deepEqual(titles(lines(
    '\\let\\ifdraft\\iffalse',
    '\\let\\ifprint=\\iffalse',
    '\\section{Shown}',
    '\\fi',
    '\\section{Also shown}',
  )), [['section', 'Shown'], ['section', 'Also shown']]);
});

test('positions match the editor in files with Windows line endings', () => {
  // The editor counts "\r\n" as one character; the outline must too, or a
  // click lands one line further down for every line above it.
  const unix = lines('\\section{One}', 'text', '', '\\section{Two}', 'more', '\\subsection{Three}');
  const windows = unix.replace(/\n/g, '\r\n');
  assert.deepEqual(parseOutline(windows), parseOutline(unix));
  assert.deepEqual(parseOutline(unix.replace(/\n/g, '\r')), parseOutline(unix));
  for (const item of parseOutline(windows)) assert.ok(unix.startsWith('\\', item.index));
});

test('large and awkward sources are handled quickly', () => {
  for (const [name, text, count] of [
    ['20k headings on one line', '\\section{x} '.repeat(20000), 20000],
    ['20k unclosed on one line', '\\section{ '.repeat(20000), 0],
    ['20k \\verb on one line', '\\verb|a| \\verb+b '.repeat(20000), 0],
    ['20k \\iffalse without \\fi', '\\iffalse \\ifx '.repeat(20000), 0],
    ['20k unclosed verbatim', '\\begin{verbatim} '.repeat(20000), 0],
    ['8 MB of lines', '\\section{Heading}\nSome text here.\n'.repeat(250000), 250000],
  ]) {
    const started = performance.now();
    const found = parseOutline(text).length;
    const ms = performance.now() - started;
    assert.equal(found, count, name);
    assert.ok(ms < 1500, `${name} took ${Math.round(ms)} ms`);
  }
});

test('\\iff and \\newif\\ifdraft inside \\iffalse do not swallow its \\fi', () => {
  assert.deepEqual(titles(lines(
    '\\iffalse',
    'An old proof: $a \\iff b$.',
    '\\section{Hidden}',
    '\\fi',
    '\\section{After iff}',
    '\\iffalse',
    '\\newif\\ifdraft',
    '\\let\\ifprint\\iftrue',
    '\\ifoot{page \\thepage}',
    '\\section{Hidden too}',
    '\\fi',
    '\\section{After newif}',
  )), [['section', 'After iff'], ['section', 'After newif']]);
});

test('a real conditional inside \\iffalse still needs its own \\fi', () => {
  assert.deepEqual(titles(lines(
    '\\iffalse',
    '\\ifdraft \\section{Hidden} \\fi',
    '\\section{Still hidden}',
    '\\fi',
    '\\section{Shown}',
  )), [['section', 'Shown']]);
});
