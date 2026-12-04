/**
 * Parse a LaTeX .log into structured {type, file, line, message} entries.
 *
 * Handles both error formats:
 *  - file-line-error style (we compile with -file-line-error):
 *      ./main.tex:3: Undefined control sequence.
 *  - classic style:
 *      ! Undefined control sequence.
 *      l.3 \undefinedmacro
 *
 * `line` is the SOURCE line number when known, else null.
 */
export function parseLatexLog(logText) {
  const entries = [];
  const lines = logText.split('\n');

  // ./chapters/intro.tex:42: Some error message.
  const fileLineError = /^(?:\.[\\/])?([^:\n]+?\.\w+):(\d+):\s*(.+)$/;
  // l.42 <context>
  const contextLine = /^l\.(\d+)\s/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fle = line.match(fileLineError);
    if (fle) {
      entries.push({
        type: 'error',
        file: fle[1].replace(/\\/g, '/'),
        line: parseInt(fle[2], 10),
        message: fle[3].trim(),
      });
      continue;
    }

    if (line.startsWith('! ')) {
      // Classic error: scan ahead a few lines for "l.<num>" source context
      let srcLine = null;
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
        const ctx = lines[j].match(contextLine);
        if (ctx) { srcLine = parseInt(ctx[1], 10); break; }
      }
      entries.push({
        type: 'error',
        file: null,
        line: srcLine,
        message: line.substring(2).trim(),
      });
      continue;
    }

    if (line.startsWith('LaTeX Warning:')) {
      // Undefined references etc. — may carry "on input line N"
      const m = line.match(/on input line (\d+)/);
      entries.push({
        type: 'warning',
        file: null,
        line: m ? parseInt(m[1], 10) : null,
        message: line.substring(14).trim(),
      });
      continue;
    }

    if (line.includes('Warning:')) {
      // Package/font warnings (e.g. "Package hyperref Warning: ...")
      entries.push({ type: 'warning', file: null, line: null, message: line.trim() });
    }
  }

  return entries;
}
