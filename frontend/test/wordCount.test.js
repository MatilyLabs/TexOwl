/**
 * The word count (View > Word count). Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords } from '../src/components/Editor/wordCount.js';

test('plain text counts its words', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('One two three.'), 3);
  assert.equal(countWords('  spaced\n\nout   words\r\nhere '), 4);
});

test('commands, comments and the preamble are not words', () => {
  const doc = [
    '\\documentclass[12pt]{article}',
    '\\usepackage{graphicx} % a package',
    '\\title{Not counted here}',
    '\\begin{document}',
    '% a whole comment line with many words',
    '\\section{Two Words}',
    'Five words of real text. % and a trailing comment',
    '\\end{document}',
    'ignored after the end',
  ].join('\n');
  assert.equal(countWords(doc), 7);
});

test('formatting commands keep their text; references and file names do not count', () => {
  assert.equal(countWords('This is \\textbf{very bold} and \\emph{fine}.'), 6);
  assert.equal(countWords('See Figure~\\ref{fig:one} and \\cite{knuth1984, lamport} here.'), 4);
  assert.equal(countWords('\\includegraphics[width=0.8\\linewidth]{figures/plot.pdf}'), 0);
  assert.equal(countWords('\\label{sec:intro}\\input{chapters/one}'), 0);
  assert.equal(countWords('\\href{https://example.com/a/b}{link text} and \\textcolor{red}{red words}'), 5);
  assert.equal(countWords('text\\footnote{a short note} more'), 5);
});

test('maths and verbatim text are not words', () => {
  assert.equal(countWords('Energy $E = mc^2$ is known.'), 3);
  assert.equal(countWords('Before \\[ a + b = c \\] after \\( x \\) end'), 3);
  assert.equal(countWords('A\n\\begin{equation}\n a = b + c\n\\end{equation}\nB'), 2);
  assert.equal(countWords('A\n\\begin{align*}\n a &= b \\\\ c &= d\n\\end{align*}\nB'), 2);
  assert.equal(countWords('Run \\verb|make all now| then stop'), 3);
  assert.equal(countWords('Costs 5\\$ and 10\\% more'), 5); // an escaped % or $ is text, not a comment or maths
});

test('environments and tables count their text only', () => {
  const doc = [
    '\\begin{figure}[htbp]',
    '  \\centering',
    '  \\caption{A short caption}',
    '\\end{figure}',
    '\\begin{tabular}{l|l}',
    '  Name & Value \\\\',
    '  Alpha & 12 \\\\',
    '\\end{tabular}',
    '\\begin{itemize}',
    '  \\item first thing',
    '  \\item[b] second',
    '\\end{itemize}',
  ].join('\n');
  assert.equal(countWords(doc), 3 + 4 + 3);
});

test('accented and non-English words count once each', () => {
  assert.equal(countWords("Caf\\'e na\\\"{\\i}ve r\\'esum\\'e"), 3);
  assert.equal(countWords('Überraschung für später — 日本語 текст'), 5);
  assert.equal(countWords('well-known state-of-the-art -- 3.5 units'), 4);
});

test('a large file is counted quickly', () => {
  const text = 'Some \\textbf{text} with $x$ maths and \\cite{key} here.\n'.repeat(100000);
  const started = performance.now();
  assert.equal(countWords(text), 600000);
  assert.ok(performance.now() - started < 3000);
});
