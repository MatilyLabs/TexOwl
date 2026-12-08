import test from 'node:test';
import assert from 'node:assert/strict';
import { scanLatexDiagnostics } from '../src/components/Editor/extensions/latexDiagnostics.js';

test('flags the opening brace of an unclosed subsection argument', () => {
  const source = String.raw`\section{Methodology}\label{sec:methodology}

\subsection{Dataset Description and Preprocessing
The dataset uses \cite{example}.
`;
  const diagnostics = scanLatexDiagnostics(source);
  const opening = source.indexOf('{', source.indexOf('\\subsection'));

  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].from, opening);
  assert.equal(diagnostics[0].severity, 'error');
  assert.match(diagnostics[0].message, /Unclosed opening brace/);
});

test('accepts balanced commands, nested groups, environments, and math', () => {
  const source = String.raw`\section{A title with \textbf{nested text}}
\begin{equation}
  y = \frac{a}{b} + $x^2$ + \(z\)
\end{equation}
`;

  assert.deepEqual(scanLatexDiagnostics(source), []);
});

test('ignores comments, escaped delimiters, verb commands, and literal environments', () => {
  const source = String.raw`% unmatched { and \begin{table}
Printed \{ brace and 50\% value.
\verb|{ not structural }|
\begin{verbatim}
{ $ \begin{fake}
\end{verbatim}
`;

  assert.deepEqual(scanLatexDiagnostics(source), []);
});

test('does not lint LaTeX examples inside documentation quote environments', () => {
  const source = String.raw`\begin{vquote}
\begin{enumerate}
\item Deliberately incomplete example.
\end{vquote}
`;

  assert.deepEqual(scanLatexDiagnostics(source), []);
});

test('reports unexpected braces and mismatched or unclosed environments', () => {
  const source = String.raw`} text
\begin{figure}
\end{table}
`;
  const messages = scanLatexDiagnostics(source).map((item) => item.message);

  assert.ok(messages.some((message) => message.includes('Unexpected closing brace')));
  assert.ok(messages.some((message) => message.includes('Mismatched environment')));
  assert.ok(messages.some((message) => message.includes('figure') && message.includes('not closed')));
});

test('reports unclosed dollar and command-style math delimiters', () => {
  const source = 'Inline $x + 1 and display \\[y = 2';
  const messages = scanLatexDiagnostics(source).map((item) => item.message);

  assert.ok(messages.some((message) => message.includes('Unclosed math delimiter $')));
  assert.ok(messages.some((message) => message.includes('Unclosed math delimiter \\[')));
});

test('a percent sign in a URL is part of the URL, not a comment', () => {
  const source = String.raw`See \url{https://example.org/a%20b} and \href{https://example.org/q?x=1%2F2#top}{the page}.
\path{C:/files/50%_done} \nolinkurl{example.org/%7Euser}
\href{https://example.org/100%}{a {nested} title}
`;
  assert.deepEqual(scanLatexDiagnostics(source), []);
});

test('an unclosed URL argument is still reported', () => {
  const source = String.raw`See \url{https://example.org/a%20b

Next paragraph.
`;
  const diagnostics = scanLatexDiagnostics(source);
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0].message, /Unclosed opening brace/);
});

test('\\lstinline delimiters hold literal text', () => {
  const source = String.raw`Use \lstinline|{| to open and \lstinline[language=C]!if (x) { % no!.
\lstinline{balanced()} is an ordinary argument.
`;
  assert.deepEqual(scanLatexDiagnostics(source), []);
});
