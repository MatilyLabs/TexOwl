// What the toolbar buttons (Bold, Section, List...) put into the document.

// command -> [text before, text after, placeholder when nothing is selected]
const SNIPPETS = {
  section: ['\\section{', '}', 'Section title'],
  bold: ['\\textbf{', '}', 'bold text'],
  italic: ['\\textit{', '}', 'italic text'],
  math: ['$', '$', 'x^2'],
  link: ['\\href{https://example.com}{', '}', 'link text'],
  citation: ['\\cite{', '}', 'citation-key'],
  figure: [
    '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{',
    '}\n  \\caption{Caption}\n  \\label{fig:label}\n\\end{figure}',
    'figure-file',
  ],
  table: [
    '\\begin{table}[htbp]\n  \\centering\n  \\begin{tabular}{ll}\n    ',
    '\n  \\end{tabular}\n  \\caption{Caption}\n\\end{table}',
    'Column 1 & Column 2 \\\\',
  ],
  list: [
    '\\begin{itemize}\n  \\item ',
    '\n\\end{itemize}',
    'List item',
  ],
};

// A blank line inside \textbf{...} or $...$ is a LaTeX error ("Paragraph
// ended before ..."), so these wrap each selected paragraph on its own.
const PER_PARAGRAPH = new Set(['bold', 'italic', 'math']);
// These take one line of text: the first selected line.
const FIRST_LINE = new Set(['section', 'link']);

/**
 * The text a toolbar command inserts in place of `selected`, and the part of
 * it to select afterwards (offsets within the inserted text):
 * { insert, selectFrom, selectTo }, or null for an unknown command.
 */
export function buildSnippet(command, selected = '') {
  const snippet = SNIPPETS[command];
  if (!snippet) return null;
  const [before, after, placeholder] = snippet;
  const around = (inner) => ({
    insert: `${before}${inner}${after}`,
    selectFrom: before.length,
    selectTo: before.length + inner.length,
  });
  if (!selected.trim()) return around(selected.includes('\n') ? placeholder : (selected || placeholder));
  if (!selected.includes('\n')) return around(selected);

  if (PER_PARAGRAPH.has(command)) {
    // Split at blank lines, keeping them; wrap the text of each paragraph
    // and leave the white space around it where it was.
    const insert = selected.split(/(\n[ \t]*\n\s*)/).map((part, index) => {
      if (index % 2 === 1) return part;
      const [, lead, text, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part);
      return text ? `${lead}${before}${text}${after}${trail}` : part;
    }).join('');
    return { insert, selectFrom: 0, selectTo: insert.length };
  }

  if (FIRST_LINE.has(command)) {
    const lines = selected.split('\n');
    const first = lines.findIndex((line) => line.trim());
    const indent = /^\s*/.exec(lines[first])[0];
    const text = lines[first].trim();
    const start = lines.slice(0, first).join('\n').length + (first > 0 ? 1 : 0) + indent.length + before.length;
    lines[first] = `${indent}${before}${text}${after}`;
    return { insert: lines.join('\n'), selectFrom: start, selectTo: start + text.length };
  }

  if (command === 'list') {
    // One item per selected line.
    const items = selected.split('\n').map((line) => line.trim()).filter(Boolean);
    const insert = `\\begin{itemize}\n${items.map((item) => `  \\item ${item}`).join('\n')}\n\\end{itemize}`;
    return { insert, selectFrom: 0, selectTo: insert.length };
  }

  return around(selected);
}
