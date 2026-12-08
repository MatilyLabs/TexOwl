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
