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

// Each case: a name, the source, and the titles the outline must list.
const shown = (doc) => parseOutline(doc).map((item) => item.title);
const check = (cases) => {
  for (const [name, doc, want] of cases) assert.deepEqual(shown(doc), want, name);
};
// \iffalse, then `inside`, then a section that must stay hidden.
const dead = (...inside) => lines('\\iffalse', ...inside, '\\section{Dead}', '\\fi', '\\section{After}');

test('\\if... macros that take braces have no \\fi of their own', () => {
  check([
    ['ifdraft package', dead('\\ifdraft{a}{b}'), ['After']],
    ['biblatex', dead('\\iffieldundef{title}{a}{b}'), ['After']],
    ['biblatex, more', dead('\\ifentrytype{book}{a}{b} \\ifkeyword{k}{a}{b} \\ifbibstring{s}{a}{b}'), ['After']],
    ['a space before the brace', dead('\\ifnameundef {author}{a}{b}'), ['After']],
    ['etoolbox', dead('\\ifstrequal{a}{b}{x}{y}'), ['After']],
    ['etoolbox toggle', dead('\\iftoggle{t}{x}{y}'), ['After']],
    ['etoolbox without a brace', dead('\\ifdef\\foo{a}{b} \\ifblank{}{a}{b}'), ['After']],
    ['babel', dead('\\iflanguage{english}{x}{y}'), ['After']],
    ['KOMA-Script', dead('\\ifthispageodd{x}{y}', '\\ifoot{x}', '\\ifoot[x]{y}'), ['After']],
    ['ifthen', dead('\\ifthenelse{\\equal{a}{b}}{x}{y}'), ['After']],
    ['the arrow', dead('$a \\iff b$'), ['After']],
    ['capitalised', dead('\\IfFileExists{a}{b}{c}'), ['After']],
    ['internal', dead('\\@ifpackageloaded{x}{a}{b}'), ['After']],
  ]);
});

test('TeX conditionals inside a dead branch need their own \\fi', () => {
  check([
    ['ifx with \\else', dead('\\ifx\\a\\b \\section{D1}\\else \\section{D2}\\fi'), ['After']],
    ['ifnum, then the live \\else', lines('\\iffalse', '\\ifnum1=1 \\section{D1}\\fi', '\\else', '\\section{Live}', '\\fi'), ['Live']],
    ['ifcase', dead('\\ifcase0 a\\or b\\fi'), ['After']],
    ['ifcsname', dead('\\ifcsname foo\\endcsname x\\fi'), ['After']],
    ['ifdefined', dead('\\ifdefined\\x a\\fi'), ['After']],
    ['ifpdf', dead('\\ifpdf x\\fi'), ['After']],
    ['a primitive before a brace', dead('\\ifmmode{x}\\else{y}\\fi'), ['After']],
    ['an engine test before a brace', dead('\\ifpdf{x}\\fi'), ['After']],
    ['a \\newif name before a brace', lines('\\newif\\iffoo', dead('\\iffoo{x}\\fi')), ['After']],
    ['a name of another package', dead('\\ifanonymous x\\else y\\fi'), ['After']],
  ]);
});

test('defining an \\if... name inside a dead branch opens nothing', () => {
  check([
    ['newif', dead('\\newif\\iffoo'), ['After']],
    ['let', dead('\\let\\ifmine\\iftrue'), ['After']],
    ['let =', dead('\\let\\ifmine=\\iffalse'), ['After']],
    ['newcommand', dead('\\newcommand{\\ifmy}{x}'), ['After']],
    ['newcommand without braces', dead('\\newcommand\\ifmy[1]{x}', '\\newcommand*{\\ifmyb}[1]{x}'), ['After']],
    ['def', dead('\\def\\ifmy{x}', '\\long\\def\\ifmyb#1{x}', '\\gdef\\ifmyc#1#2{x}'), ['After']],
    ['other definitions', dead(
      '\\providecommand{\\ifa}{x}',
      '\\renewcommand*{\\ifb}{x}',
      '\\DeclareRobustCommand{\\ifc}{x}',
      '\\newrobustcmd{\\ifd}{x}',
      '\\NewDocumentCommand{\\ife}{m}{x}',
    ), ['After']],
    ['a macro defined elsewhere, used without a brace', lines('\\newcommand{\\ifmy}{x}', dead('\\ifmy text')), ['After']],
  ]);
});

test('the \\else branch of \\iftrue is dead', () => {
  check([
    ['iftrue', lines('\\iftrue', '\\section{Live}', '\\else', '\\section{Dead}', '\\fi', '\\section{After}'), ['Live', 'After']],
    ['without \\else', lines('\\iftrue', '\\section{Live}', '\\fi', '\\section{After}', '\\else', '\\section{Stray}'), ['Live', 'After', 'Stray']],
    ['conditionals in both branches', lines(
      '\\iftrue',
      '\\ifx a b \\section{One}\\else \\section{Two}\\fi',
      '\\section{Live}',
      '\\else',
      '\\ifx a a \\section{Dead 1}\\else \\section{Dead 2}\\fi',
      '\\section{Dead}',
      '\\fi',
      '\\section{After}',
    ), ['One', 'Two', 'Live', 'After']],
    ['inside the live \\else of \\iffalse', lines(
      '\\iffalse',
      '\\section{Dead}',
      '\\else',
      '\\section{Live}',
      '\\iftrue \\section{Live 2}\\else \\section{Dead 2}\\fi',
      '\\fi',
      '\\section{After}',
    ), ['Live', 'Live 2', 'After']],
    ['\\iffalse with \\else inside \\iftrue', lines(
      '\\iftrue',
      '\\iffalse \\section{Dead 1}\\else \\section{Live 1}\\fi',
      '\\else',
      '\\section{Dead 2}',
      '\\fi',
      '\\section{After}',
    ), ['Live 1', 'After']],
    ['brace-style macro in the live branch', lines('\\iftrue', '\\ifdraft{a}{b}', '\\else', '\\section{Dead}', '\\fi', '\\section{After}'), ['After']],
    ['naming it is not using it', lines('\\let\\ifdraft\\iftrue', '\\section{A}', '\\else', '\\section{B}', '\\fi'), ['A', 'B']],
    ['in a comment', lines('% \\iftrue', '\\section{A}', '\\else', '\\section{B}'), ['A', 'B']],
    ['unterminated', lines('\\iftrue', '\\section{A}', '\\else', '\\section{Dead}'), ['A']],
  ]);
});

test('what does and does not start or end a dead branch', () => {
  check([
    ['basic', dead(), ['After']],
    ['two in a row', lines('\\iffalse', '\\section{D1}', '\\fi', '\\section{Mid}', '\\iffalse', '\\section{D2}', '\\fi', '\\section{After}'), ['Mid', 'After']],
    ['unterminated', lines('\\section{A}', '\\iffalse', '\\section{Dead}'), ['A']],
    ['in a comment', lines('% \\iffalse', '\\section{A}', '% \\fi'), ['A']],
    ['in verbatim', lines('\\begin{verbatim}', '\\iffalse', '\\end{verbatim}', '\\section{A}'), ['A']],
    ['in \\verb', lines('x \\verb|\\iffalse| y', '\\section{A}'), ['A']],
    ['after a line break', lines('x\\\\iffalse', '\\section{A}'), ['A']],
    ['a longer name', lines('\\makeatletter\\iffalse@x', '\\section{A}'), ['A']],
    ['\\let', lines('\\let\\ifdraft\\iffalse', '\\section{A}'), ['A']],
    ['a \\newif name is not evaluated', lines('\\newif\\iffoo', '\\section{A}', '\\iffoo', '\\section{B}', '\\fi'), ['A', 'B']],
    ['\\fi in a comment', dead('% \\fi'), ['After']],
    ['an escaped percent sign', lines('\\iffalse', '50\\% done \\fi', '\\section{After}'), ['After']],
    ['a command that starts with \\fi', dead('\\fileX'), ['After']],
    // TeX does not run \verb in a dead branch, so the \fi in it ends the
    // branch (pdflatex typesets "Dead" and then reports "Extra \fi").
    ['\\fi in \\verb', dead('\\verb|\\fi|'), ['Dead', 'After']],
  ]);
});

test('many conditionals are handled quickly', () => {
  for (const [name, text, count] of [
    ['20k \\iftrue without \\fi', '\\iftrue \\section{x} '.repeat(20000), 20000],
    ['20k \\iftrue \\else', '\\iftrue \\else \\section{x} '.repeat(20000), 0],
    ['20k brace-style macros in a dead branch', `\\iffalse ${'\\ifmy{a}{b} \\ifmy x \\fi '.repeat(20000)}\\fi \\section{x}`, 1],
    ['2 MB of commands', '\\\\ \\% \\alpha{} '.repeat(150000), 0],
  ]) {
    const started = performance.now();
    const found = parseOutline(text).length;
    const ms = performance.now() - started;
    assert.equal(found, count, name);
    assert.ok(ms < 1500, `${name} took ${Math.round(ms)} ms`);
  }
});
