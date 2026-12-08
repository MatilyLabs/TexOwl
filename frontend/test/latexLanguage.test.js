/**
 * The LaTeX colouring (frontend/src/components/Editor/extensions/latexLanguage.js).
 * Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StringStream } from '@codemirror/language';
import { latexToken, startLatex } from '../src/components/Editor/extensions/latexLanguage.js';

/** The tokens of a document: [[text, style], ...] with plain text left out. */
function tokens(source) {
  const state = startLatex();
  const found = [];
  for (const line of source.split('\n')) {
    const stream = new StringStream(line, 4, 2);
    while (!stream.eol()) {
      stream.start = stream.pos;
      const style = latexToken(stream, state);
      assert.ok(stream.pos > stream.start, 'the tokenizer always moves forward');
      if (style) found.push([line.slice(stream.start, stream.pos), style]);
    }
  }
  return found;
}

const styleOf = (source, text) => tokens(source).filter(([token]) => token.includes(text)).map(([, style]) => style);

test('a percent sign in a URL does not start a comment', () => {
  const source = String.raw`\url{https://example.org/a%20b} after
\href{https://example.org/q%3Fx}{link text} % a real comment`;
  assert.deepEqual(styleOf(source, '%20b'), ['labelName']);
  assert.deepEqual(styleOf(source, '%3Fx'), ['labelName']);
  assert.deepEqual(styleOf(source, 'a real comment'), ['comment']);
  assert.equal(tokens(source).filter(([, style]) => style === 'comment').length, 1);
});

test('a percent sign in a label or a heading still starts a comment', () => {
  const source = String.raw`\label{sec:a % rest
}
\section{Title % rest
}`;
  assert.equal(tokens(source).filter(([, style]) => style === 'comment').length, 2);
});

test('\\verb and \\lstinline text is literal', () => {
  const source = String.raw`\verb|50% {| then \lstinline!a % b! and \lstinline[language=C]|{| end % comment
\section{Next}`;
  const found = tokens(source);
  assert.deepEqual(found.filter(([, style]) => style === 'texVerbatim').map(([text]) => text), ['|50% {|', '!a % b!', '[language=C]|{|']);
  assert.deepEqual(found.filter(([, style]) => style === 'comment').map(([text]) => text), ['% comment']);
  assert.deepEqual(styleOf(source, 'Next'), ['heading'], 'the braces in the verbatim text opened nothing');
});

const withStyle = (source, style) => tokens(source).filter(([, found]) => found === style).map(([text]) => text);

test('\\lstinline{...} is literal up to its first closing brace', () => {
  const source = String.raw`\lstinline{100%} after, \lstinline[language=C]{a%b} and \lstinline{a{b} end % comment
\section{Next}`;
  assert.deepEqual(withStyle(source, 'texVerbatim'), ['{100%}', '[language=C]{a%b}', '{a{b}']);
  assert.deepEqual(withStyle(source, 'comment'), ['% comment']);
  assert.deepEqual(styleOf(source, 'Next'), ['heading']);
});

test('\\mintinline code is literal, between braces or two delimiters', () => {
  const source = String.raw`\mintinline{python}|a{%| then \mintinline[style=bw]{python}{d = {'a': 1} # 100%} end % comment
\section{Next}`;
  assert.deepEqual(withStyle(source, 'texVerbatim'), ['{python}|a{%|', "[style=bw]{python}{d = {'a': 1} # 100%}"]);
  assert.deepEqual(withStyle(source, 'comment'), ['% comment']);
  assert.deepEqual(styleOf(source, 'Next'), ['heading']);
});

test('\\url|...| and \\path|...| are literal', () => {
  const source = String.raw`\url|a%b| after, \path|C:\a{b%| end % comment
\section{Next}`;
  assert.deepEqual(withStyle(source, 'texVerbatim'), ['|a%b|', String.raw`|C:\a{b%|`]);
  assert.deepEqual(withStyle(source, 'comment'), ['% comment']);
  assert.deepEqual(styleOf(source, 'Next'), ['heading']);
  // The text after it is ordinary LaTeX again.
  assert.deepEqual(withStyle(String.raw`\url|a| {x % comment`, 'comment'), ['% comment']);
  // The braced forms are coloured as arguments, as before.
  assert.deepEqual(styleOf(String.raw`\url{a%20b} \path{C:/a%20c}`, '%20'), ['labelName', 'labelName']);
});

test('the \\path of TikZ is not literal text', () => {
  const source = String.raw`\path[draw] (0,0) -- (1,1); \path (a) edge (b); \path(c); \path; % comment`;
  assert.deepEqual(withStyle(source, 'texVerbatim'), []);
  assert.deepEqual(withStyle(source, 'comment'), ['% comment']);
});
