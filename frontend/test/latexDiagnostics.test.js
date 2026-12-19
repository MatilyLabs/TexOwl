import test from 'node:test';
import assert from 'node:assert/strict';
import { isGeneratedFile, scanLatexDiagnostics } from '../src/components/Editor/extensions/latexDiagnostics.js';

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
\lstinline{balanced()} is literal too.
`;
  assert.deepEqual(scanLatexDiagnostics(source), []);
});

const messages = (source) => scanLatexDiagnostics(source).map((item) => item.message);

test('\\lstinline{...} is literal up to its first closing brace', () => {
  // listings reads it like \lstinline|...| with "}" as the end.
  assert.deepEqual(messages(String.raw`Rate: \lstinline{a = 100% done} and more.

\lstinline[language=C]{a%b} then \lstinline{a\} and \lstinline{a{b} {ok}.
`), []);

  const source = String.raw`\lstinline{a%b} {unclosed`;
  const found = scanLatexDiagnostics(source);
  assert.equal(found.length, 1);
  assert.equal(found[0].from, source.lastIndexOf('{'));
  assert.match(found[0].message, /Unclosed opening brace/);

  assert.deepEqual(messages('\\lstinline{a = 1\nnext line'), ['Unclosed \\lstinline delimiter "{".']);
  assert.deepEqual(messages(String.raw`\lstinline{x{y}z}`), ['Unexpected closing brace "}".']);
});

test('a backslash in \\path and \\url is an ordinary character', () => {
  assert.deepEqual(messages(String.raw`A \path{C:\dir\} B {ok}.
A \url{C:\dir\} B {ok}.
`), []);
  assert.deepEqual(messages(String.raw`\path{C:\dir\} {unclosed`), ['Unclosed opening brace "{". Add the matching "}".']);
});

test('hyperref keeps the backslash as an escape in \\href and \\nolinkurl', () => {
  assert.deepEqual(messages(String.raw`\href{http://a/\}b}{text} \href{http://a/\{b\}\%\#x}{text} \nolinkurl{a\}b} {ok}`), []);
  // The URL does not end at "\}", so the argument is not closed.
  assert.deepEqual(messages(String.raw`\href{C:\dir\}{text}`), ['Unclosed opening brace "{". Add the matching "}".']);
});

test('\\mintinline code is literal, between braces or two delimiters', () => {
  assert.deepEqual(messages(String.raw`\mintinline{python}|a{%| and \mintinline{python}{a%b} {ok}.

\mintinline[style=bw]{python}{d = {'a': 1} # 100%} and \mintinline{c}{a\} and \mintinline{tex}!$\begin{x}! {ok}.

\mintinline{c}{if (x) { % on
two lines }} and \mintinline{c}+{ %
+ {ok}.
`), []);

  assert.deepEqual(messages(String.raw`\mintinline{python}{a%b} $x`), ['Unclosed math delimiter $. Add $.']);
  assert.deepEqual(messages('\\mintinline{python}{a{b}\n\nNext {ok}.'), ['Unclosed opening brace "{". Add the matching "}".']);
  assert.deepEqual(messages('\\mintinline{python}|a{b\n\nNext {ok}.'), ['Unclosed \\mintinline delimiter "|".']);
});

test('\\url|...| and \\path|...| hold literal text', () => {
  assert.deepEqual(messages(String.raw`Path \path|C:\temp\%x{| and \url|http://a.com/{%7E| end {ok}.`), []);
  assert.deepEqual(messages(String.raw`\url|a%b| {unclosed`), ['Unclosed opening brace "{". Add the matching "}".']);
  // Not closed on the line: read as ordinary LaTeX, and nothing is reported.
  assert.deepEqual(messages(String.raw`\path|abc {ok}`), []);
});

test('the \\path of TikZ is ordinary LaTeX', () => {
  assert.deepEqual(messages(String.raw`\path[draw] (0,0) -- (1,1) node {a};
\path (a) edge (b); \path(0,0) node {b}; \path; \path<1-> (c) node {d};
`), []);
  assert.deepEqual(messages(String.raw`\path[draw] (0,0) node {x;`), ['Unclosed opening brace "{". Add the matching "}".']);
});

test('mistakes right after literal text are still reported', () => {
  assert.deepEqual(messages(String.raw`\url{http://a/%} {unclosed`), ['Unclosed opening brace "{". Add the matching "}".']);
  assert.deepEqual(messages(String.raw`\verb|{| \end{itemize}`), ['Unexpected \\end{itemize} without a matching \\begin.']);
  assert.deepEqual(messages(String.raw`\href{a%}{b} $x`), ['Unclosed math delimiter $. Add $.']);
  assert.deepEqual(messages('\\verb|abc\nnext {ok}'), ['Unclosed \\verb delimiter "|".']);
  // "\\" is a line break; the "verb" after it is text.
  assert.deepEqual(messages(String.raw`a\\verb|{| {ok}`), ['Unclosed opening brace "{". Add the matching "}".']);
});

test('literal commands inside comments and verbatim are not read', () => {
  assert.deepEqual(messages('% \\verb|{\n% \\url{a\n% \\lstinline{a\n% \\mintinline{c}{a\n{ok}'), []);
  assert.deepEqual(messages('\\begin{verbatim}\n\\verb|{\n\\lstinline{\n\\end{verbatim}\n{ok}'), []);
  assert.deepEqual(messages('\\begin{lstlisting}\n\\url{%\n\\mintinline{c}{\n\\end{lstlisting}\n{ok}'), []);
  assert.deepEqual(messages(String.raw`\verb+a{%}+ \verb!}! \verb*|{| \lstinline[language=C]|a{%| {ok}`), []);
});

test('a literal-argument command that is being defined or named is not a use', () => {
  const clean = [
    String.raw`\providecommand{\path}[1]{#1}`,
    String.raw`\providecommand{\url}[1]{\texttt{#1}}`,
    String.raw`\newcommand\path[1]{#1}`,
    String.raw`\newcommand*{\path}[1]{#1}`,
    String.raw`\renewcommand{\url}{\relax}`,
    String.raw`\DeclareRobustCommand\path[1]{#1}`,
    String.raw`\NewDocumentCommand{\path}{m}{#1}`,
    String.raw`\def\path#1{#1}`,
    String.raw`\let\oldurl\url`,
    String.raw`\let\oldpath=\path`,
    String.raw`\let\path\relax`,
    String.raw`\DeclareUrlCommand\path{\urlstyle{rm}}`,
    String.raw`\expandafter\url\csname x\endcsname`,
    String.raw`\providecommand{\path }[1]{#1}`,
    '\\providecommand{\\path}\n[1]{#1}',
  ];
  for (const source of clean) assert.deepEqual(messages(source), [], source);
  // The bibliography file line from the bug report, with its neighbours.
  assert.deepEqual(messages('\\providecommand{\\url}[1]{\\texttt{#1}}\n\\providecommand{\\path}[1]{#1}\n\\begin{thebibliography}{1}\n\\end{thebibliography}\n'), []);
});

test('a real use of a literal-argument command is still literal', () => {
  assert.deepEqual(messages(String.raw`See \url{http://a.b/c_d%20e} and \path{C:\dir\{x} here`), []);
  assert.deepEqual(messages(String.raw`\newcommand{\site}{\url{http://a.b/c%d}}`), []);
  assert.deepEqual(messages(String.raw`\path|a{b|`), []);
});

test('a genuine unclosed brace after a definition is still reported', () => {
  const found = messages(String.raw`\providecommand{\path}[1]{#1}
\section{Open`);
  assert.equal(found.length, 1);
  assert.match(found[0], /Unclosed opening brace/);
  assert.equal(messages(String.raw`\newcommand\path[1]{#1`).length, 1);
});

test('generated files are recognised by name', () => {
  for (const name of ['main.bbl', 'a/b/main.aux', 'x.toc', 'x.lof', 'x.lot', 'x.out', 'x.bcf', 'x.run.xml', 'x.ind', 'x.gls', 'x.nav', 'x.snm', 'x.vrb', 'x.synctex', 'MAIN.BBL']) {
    assert.equal(isGeneratedFile(name), true, name);
  }
  for (const name of ['main.tex', 'refs.bib', 'sty.sty', 'bbl.tex', 'notes', '', undefined]) {
    assert.equal(isGeneratedFile(name), false, String(name));
  }
});

