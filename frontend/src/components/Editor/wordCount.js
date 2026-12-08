// Word count of a LaTeX source: the words a reader sees, not the markup.
// An estimate in the spirit of texcount: comments, commands, labels,
// citations, file names and maths are left out; titles, captions and
// footnotes count.

// Commands whose arguments are not text of the document.
const NOT_TEXT = [
  'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref',
  'cite', 'citep', 'citet', 'citeauthor', 'citeyear', 'parencite', 'textcite', 'autocite', 'footcite', 'nocite',
  'includegraphics', 'input', 'include', 'includeonly', 'bibliography', 'bibliographystyle', 'addbibresource',
  'usepackage', 'documentclass', 'RequirePackage', 'graphicspath', 'pagestyle', 'thispagestyle',
  'setlength', 'setcounter', 'addtocounter', 'vspace', 'hspace', 'url', 'hypersetup', 'geometry',
  'newcommand', 'renewcommand', 'providecommand', 'newenvironment', 'renewenvironment', 'DeclareMathOperator',
  'definecolor', 'color', 'textcolor', 'bibitem', 'index', 'glsaddall', 'printbibliography',
].join('|');

const ARGUMENT = '(?:\\s*\\[[^\\][]*\\]|\\s*\\{(?:[^{}]|\\{(?:[^{}]|\\{[^{}]*\\})*\\})*\\})';
const NOT_TEXT_COMMAND = new RegExp(`\\\\(?:${NOT_TEXT})\\*?(?![A-Za-z@])${ARGUMENT}*`, 'g');
// \textcolor{red}{words} and \href{address}{words}: the last argument is text.
const LAST_ARGUMENT_IS_TEXT = new RegExp(`\\\\(?:textcolor|href)(?![A-Za-z@])\\s*\\{[^{}]*\\}`, 'g');
const MATH_OR_VERBATIM = /\\begin\s*\{(equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat|verbatim|Verbatim|lstlisting|minted|comment|tikzpicture|filecontents)(\*?)\}[\s\S]*?\\end\s*\{\1\2\}/g;

/** Number of words of text in a LaTeX source. */
export function countWords(source) {
  if (!source) return 0;
  let text = source.replace(/\r\n?/g, '\n');
  // Comments first (an escaped \% is text), so nothing commented out counts.
  text = text.replace(/(^|[^\\])((?:\\\\)*)%.*$/gm, '$1$2');
  // Only the document itself: the preamble is settings, not prose.
  const start = /\\begin\s*\{document\}/.exec(text);
  if (start) {
    text = text.slice(start.index + start[0].length);
    const end = /\\end\s*\{document\}/.exec(text);
    if (end) text = text.slice(0, end.index);
  }
  text = text
    .replace(MATH_OR_VERBATIM, ' ')
    .replace(/\\verb\*?([^A-Za-z\s])[^\n]*?\1/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/(^|[^\\])\$(?:\\.|[^$\\])*\$/g, '$1 ')
    .replace(LAST_ARGUMENT_IS_TEXT, ' ')
    .replace(NOT_TEXT_COMMAND, ' ')
    // \begin{figure}[htbp], \begin{tabular}{ll}, \end{figure}: markup.
    .replace(new RegExp(`\\\\(?:begin|end)\\s*\\{[^{}]*\\}${ARGUMENT}*`, 'g'), ' ')
    // Accents stay part of their word: Caf\'e, na\"{\i}ve.
    .replace(/\\['`^"~=.]\s*\{?\\?([A-Za-z])\}?/g, '$1')
    // Escaped characters and line breaks, then every other command name
    // (its braces go below; the text inside them stays).
    .replace(/\\\\(\[[^\]]*\])?/g, ' ')
    .replace(/\\[%&$#_{}]/g, ' ')
    .replace(/\\[A-Za-z@]+\*?(\s*\[[^\][]*\])?/g, ' ')
    .replace(/\\./g, ' ')
    .replace(/[{}~&]/g, ' ');
  // A word has at least one letter or digit ("--" and "3.5" aside: digits count).
  return text.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}
