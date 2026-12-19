/**
 * Matching a word clicked in the PDF to the LaTeX source, and the words at
 * the cursor to the PDF text (SyncTeX jumps). Run with `npm test` in frontend/.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findClickedText, findInTextRuns, foldText, wordAt, wordsAround,
} from '../src/components/Editor/syncTextMatch.js';

const lines = (...parts) => parts.join('\n');
// The source text a match points at.
const found = (source, line, clicked) => {
  const range = findClickedText(source, line, clicked);
  return range && { text: source.slice(range.from, range.to), line: source.slice(0, range.from).split('\n').length };
};

test('folding keeps letters and digits only, without accents or ligatures', () => {
  assert.equal(foldText('ﬂourishing,'), 'flourishing');
  assert.equal(foldText('Café naïve'), 'cafenaive');
  assert.equal(foldText('“E = mc2”'), 'emc2');
  assert.equal(foldText(''), '');
  assert.equal(foldText(undefined), '');
});

test('an exact word on the SyncTeX line', () => {
  const source = lines(
    '\\section{Intro}',
    'A paragraph on one long line, which is the case the user reported: the jump should land on the clicked word.',
  );
  assert.deepEqual(found(source, 2, { word: 'reported:', before: 'case the user', after: 'the jump should' }), { text: 'reported', line: 2 });
  const range = findClickedText(source, 2, { word: 'clicked', before: 'on the', after: 'word.' });
  assert.equal(source.slice(range.from, range.to), 'clicked');
  assert.equal(range.from, source.indexOf('clicked'));
});

test('a word on a neighbouring line, and context split across source lines', () => {
  const source = lines(
    'This is the first paragraph of the document. It contains several',
    'sentences that are wrapped over a number of source lines, so that the',
    'SyncTeX answer for a click in the middle of it can be compared with the',
  );
  // SyncTeX named line 1; the PDF line runs on into line 2.
  assert.deepEqual(found(source, 1, { word: 'sentences', before: 'contains several', after: 'that are' }), { text: 'sentences', line: 2 });
  assert.deepEqual(found(source, 3, { word: 'number', before: 'over a', after: 'of source' }), { text: 'number', line: 2 });
});

test('a word broken in the source by a comment, and one hyphenated at the end of a PDF line', () => {
  const source = lines('Some docu%', 'ment text here.');
  const range = findClickedText(source, 1, { word: 'document', before: 'Some', after: 'text' });
  assert.equal(source.slice(range.from, range.to), 'docu%\nment');
  // "docu-" ends the PDF line: the rest of the word is on the next one.
  const cut = findClickedText('A long document follows.', 1, { word: 'docu-', before: 'A long', after: '', partial: true });
  assert.equal('A long document follows.'.slice(cut.from, cut.to), 'docu');
});

test('a word inside a command argument', () => {
  const source = lines(
    'The word \\textbf{important} is in bold, while \\emph{flourishing} has a ligature.',
    '\\begin{figure}[h]',
    '  \\centering',
    '  \\includegraphics[width=0.5\\textwidth]{zebra-photo}',
    '  \\caption{A caption with the word zebra in it.}\\label{fig:zebra}',
    '\\end{figure}',
  );
  assert.deepEqual(found(source, 1, { word: 'important', before: 'The word', after: 'is in' }), { text: 'important', line: 1 });
  // The PDF shows a ligature.
  assert.deepEqual(found(source, 1, { word: 'ﬂourishing', before: 'bold, while', after: 'has a' }), { text: 'flourishing', line: 1 });
  // SyncTeX often names \end{figure}; the file name and label are not text.
  assert.deepEqual(found(source, 6, { word: 'zebra', before: 'with the word', after: 'in it.' }), { text: 'zebra', line: 5 });
  assert.deepEqual(found(source, 1, { word: 'zebra', before: '', after: '' }), null, 'alone, too far from the line');
  assert.deepEqual(found(source, 6, { word: 'zebra', before: '', after: '' }), { text: 'zebra', line: 5 });
});

test('accents written as commands, and Unicode in the source', () => {
  const source = lines('The paragraph goes on with Caf\\\'e and na\\"{\\i}ve words,', 'and Café again with Stra\\ss e.');
  const range = findClickedText(source, 1, { word: 'Café', before: 'goes on with', after: 'and naïve' });
  assert.equal(source.slice(range.from, range.to), "Caf\\'e");
  assert.deepEqual(found(source, 1, { word: 'Café', before: 'and', after: 'again with' }), { text: 'Café', line: 2 });
  const accented = findClickedText('El ni\\~no llega.', 1, { word: 'niño', before: 'El', after: 'llega.' });
  assert.equal('El ni\\~no llega.'.slice(accented.from, accented.to), 'ni\\~no');
});

test('math and words that run into each other', () => {
  const source = lines('\\begin{equation}', '  E = mc^2 + x', '\\end{equation}');
  const range = findClickedText(source, 3, { word: 'mc2', before: 'E =', after: '+ x' });
  assert.equal(source.slice(range.from, range.to), 'mc^2');
});

test('a footnote mark printed against the word', () => {
  const source = 'Here is a footnote\\footnote{The footnote text mentions giraffe.} and the';
  const range = findClickedText(source, 1, { word: 'footnote1', before: 'Here is a', after: 'and the' });
  assert.equal(range.from, source.indexOf('footnote'));
  assert.equal(source.slice(range.from, range.to), 'footnote');
});

test('a repeated word: the one nearest the SyncTeX line wins', () => {
  const source = lines(
    'the model is fitted',     // 1
    'and then the model is',   // 2
    'checked; the model is',   // 3
    'used again.',             // 4
  );
  assert.deepEqual(found(source, 3, { word: 'model', before: 'the', after: 'is' }), { text: 'model', line: 3 });
  assert.deepEqual(found(source, 1, { word: 'model', before: 'the', after: 'is' }), { text: 'model', line: 1 });
  // More context decides before distance does.
  assert.deepEqual(found(source, 3, { word: 'model', before: 'and then the', after: 'is' }), { text: 'model', line: 2 });
});

test('a word is matched whole, not inside a longer one', () => {
  const source = lines('In theory, there is a method.', 'Then the end.');
  assert.deepEqual(found(source, 1, { word: 'the', before: 'Then', after: 'end.' }), { text: 'the', line: 2 });
  assert.equal(findClickedText('In theory, there.', 1, { word: 'the', before: '', after: '' }), null);
});

test('not found: null, so the jump falls back to the line', () => {
  const source = lines('Nothing like it here.', 'Nor here.');
  assert.equal(findClickedText(source, 1, { word: 'walrus', before: 'the', after: 'is' }), null);
  assert.equal(findClickedText(source, 1, { word: '=', before: 'x', after: 'y' }), null);
  assert.equal(findClickedText(source, 1, { word: '' }), null);
  assert.equal(findClickedText(source, 1, null), null);
  assert.equal(findClickedText(null, 1, { word: 'here' }), null);
  // A line out of range is clamped, not an error.
  assert.deepEqual(found(source, 99, { word: 'Nor', before: '', after: 'here.' }), { text: 'Nor', line: 2 });
});

test('the word under a click in a line of PDF text', () => {
  const text = 'the jump should land on the clicked word, not on the start';
  assert.deepEqual(wordAt(text, text.indexOf('clicked') + 2), {
    word: 'clicked', before: 'land on the', after: 'word, not on', partial: false,
  });
  // Just after a word still counts as that word.
  assert.equal(wordAt('one two', 3).word, 'one');
  assert.equal(wordAt('one  two', 4), null);
  assert.deepEqual(wordAt('a long docu-', 9), { word: 'docu-', before: 'a long', after: '', partial: true });
  assert.equal(wordAt('', 0), null);
});

test('the words at the cursor, as the PDF would show them', () => {
  const source = lines('The word \\textbf{important} is in bold,', 'and more text follows here.');
  assert.deepEqual(wordsAround(source, source.indexOf('important') + 3), {
    word: 'important', before: 'the word', after: 'is in',
  });
  // On a command name: the next word of the line.
  assert.equal(wordsAround(source, source.indexOf('textbf')).word, 'important');
  // The context runs on into the next line.
  assert.deepEqual(wordsAround(source, source.indexOf('bold') + 1), { word: 'bold', before: 'is in', after: 'and more' });
  assert.equal(wordsAround('\\maketitle', 3), null);
});

test('the words at the cursor found in runs of PDF text', () => {
  const runs = [
    { str: 'A second paragraph follows on one single long source line, which is the', newLine: true },
    { str: 'case the user reported: the whole paragraph is one line in the editor, and', newLine: true },
    { str: 'the jump should land on the clicked word, not on the start of the para-', newLine: true },
    { str: 'graph, even when that ', newLine: true },
    { str: 'paragraph', newLine: false },
    { str: ' runs over several lines.', newLine: false },
  ];
  const clicked = runs[2].str.indexOf('clicked');
  assert.deepEqual(findInTextRuns(runs, { word: 'clicked', before: 'on the', after: 'word not' }), { run: 2, from: clicked, to: clicked + 7 });
  // Hyphenated over two lines: marked on its first part.
  const cut = findInTextRuns(runs, { word: 'paragraph', before: 'start of the', after: 'even when' });
  assert.equal(cut.run, 2);
  assert.equal(runs[2].str.slice(cut.from, cut.to), 'para-');
  // A word split into two runs on one line.
  const split = findInTextRuns(runs, { word: 'paragraph', before: 'when that', after: 'runs over' });
  assert.deepEqual(split, { run: 4, from: 0, to: 9 });
  // Several places: the distance decides.
  const near = findInTextRuns(runs, { word: 'paragraph', before: '', after: '' }, (run) => Math.abs(run - 1));
  assert.equal(near.run, 1);
  assert.equal(findInTextRuns(runs, { word: 'walrus' }), null);
});
