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
 * `file` is a project-relative path when the entry belongs to a project
 * file, else null (package and class messages).
 *
 * Options:
 *  - rootDirs: absolute folders (project source, build output) whose prefix
 *    is stripped, so paths come out relative to the project.
 */

// TeX hard-wraps log lines at max_print_line (79 characters by default).
// LuaTeX breaks some of its lines, error lines with a long path among them,
// after 80.
const WRAP_WIDTHS = [79, 80];

const isWrapped = (line) => WRAP_WIDTHS.includes(line.length) || WRAP_WIDTHS.includes(Buffer.byteLength(line, 'utf8'));

/** Join physical log lines that TeX split at the wrap width. */
export function unwrapLog(logText) {
  const physical = logText.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let buffer = '';
  for (const line of physical) {
    buffer += line;
    if (!isWrapped(line)) {
      out.push(buffer);
      buffer = '';
    }
  }
  if (buffer) out.push(buffer);
  return out;
}

const toSlash = (p) => p.replace(/\\/g, '/');

export function makeRelativizer(rootDirs = []) {
  const roots = rootDirs
    .filter(Boolean)
    .map((dir) => toSlash(dir).replace(/\/+$/, '') + '/')
    .sort((a, b) => b.length - a.length);
  const windows = process.platform === 'win32';
  return (rawPath) => {
    if (!rawPath) return null;
    let p = toSlash(rawPath.trim()).replace(/^"(.*)"$/, '$1');
    for (const root of roots) {
      const matches = windows ? p.toLowerCase().startsWith(root.toLowerCase()) : p.startsWith(root);
      if (matches) { p = p.slice(root.length); break; }
    }
    p = p.replace(/^(\.\/)+/, '');
    // Absolute paths left over belong to TeX itself (classes, packages).
    if (/^([A-Za-z]:)?\//.test(p)) return null;
    return p || null;
  };
}

// "(" followed by something that looks like a file path opens a file.
const FILE_OPEN = /^"?((?:[A-Za-z]:)?[^\s()"]*?\.[A-Za-z0-9]+)"?(?=[\s()]|$)/;

export function parseLatexLog(logText, { rootDirs = [] } = {}) {
  const entries = [];
  const lines = unwrapLog(logText || '');
  const relative = makeRelativizer(rootDirs);

  // ./chapters/intro.tex:42: Some error message.  (Windows: C:/.../intro.tex:42:)
  const fileLineError = /^((?:[A-Za-z]:)?[^:\n]*?\.\w+):(\d+):\s*(.+)$/;
  // l.42 <context>
  const contextLine = /^l\.(\d+)\s/;

  // Which file TeX was reading, from the "(file ... )" nesting in the log.
  const stack = [];
  let mainFile; // project-relative main document, once seen
  const currentFile = () => {
    for (let k = stack.length - 1; k >= 0; k -= 1) if (stack[k]) return stack[k];
    return null;
  };
  const trackFiles = (line) => {
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      if (ch === '(') {
        const m = line.slice(c + 1).match(FILE_OPEN);
        if (m) {
          // The first file opened at the top level is the main document.
          if (mainFile === undefined && !currentFile()) mainFile = relative(m[1]);
          stack.push({ path: m[1] });
          c += m[0].length;
        } else {
          stack.push(null);
        }
      } else if (ch === ')') {
        stack.pop();
      }
    }
  };
  const currentProjectFile = () => relative(currentFile()?.path);

  const startsError = (line) => line.startsWith('! ') || fileLineError.test(line);

  // A fatal error's reason follows its context on a "*** (...)" line, e.g.
  // "*** (job aborted, no legal \end found)". Look until the next error.
  const fatalReason = (from) => {
    for (let j = from; j < Math.min(from + 12, lines.length); j++) {
      if (startsError(lines[j])) return null;
      const m = lines[j].match(/^\*\*\* \((.+)\)\s*$/);
      if (m) return m[1].trim();
    }
    return null;
  };

  const fatal = new WeakSet(); // Emergency stops kept as entries
  const errorAt = new WeakMap(); // entry -> index of its log line
  const pushError = (entry, i) => {
    if (/^Emergency stop\.?$/.test(entry.message)) {
      // "Emergency stop" right after an error that has no line (a missing
      // \input file, say) is the same failure: TeX only prints the "l.N"
      // context after the stop. Give that line to the real error.
      const prev = entries[entries.length - 1];
      if (prev && prev.type === 'error' && prev.line == null && !fatal.has(prev)
          && i - errorAt.get(prev) <= 12) {
        if (entry.line != null) {
          prev.line = entry.line;
          prev.file = entry.file ?? prev.file;
        }
        return;
      }
      const reason = fatalReason(i + 1);
      if (reason) entry.message = `Emergency stop: ${reason}.`;
      fatal.add(entry);
    }
    errorAt.set(entry, i);
    entries.push(entry);
  };

  let skipNext = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fle = line.match(fileLineError);
    if (fle) {
      pushError({
        type: 'error',
        file: relative(fle[1]),
        line: parseInt(fle[2], 10),
        message: fle[3].trim(),
      }, i);
      continue;
    }

    if (line.startsWith('! ')) {
      // Classic error: scan ahead a few lines for "l.<num>" source context,
      // stopping at the next error so we never take its line.
      let srcLine = null;
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
        if (startsError(lines[j])) break;
        const ctx = lines[j].match(contextLine);
        if (ctx) { srcLine = parseInt(ctx[1], 10); break; }
      }
      pushError({
        type: 'error',
        file: currentProjectFile(),
        line: srcLine,
        message: line.substring(2).trim(),
      }, i);
      continue;
    }

    if (line.trim() === 'No pages of output.') {
      // An empty document body: TeX stops without any "!" error. A draft or
      // partial build's main file is TexOwl's generated wrapper: no link.
      const file = mainFile && !/(^|\/)__texowl_[^/]*\.tex$/.test(mainFile) ? mainFile : null;
      entries.push({
        type: 'error',
        file,
        line: null,
        message: 'The document produced no pages: there is nothing between \\begin{document} and \\end{document} yet.',
      });
      continue;
    }

    if (line.startsWith('LaTeX Warning:')) {
      // Undefined references etc. — may carry "on input line N"
      const m = line.match(/on input line (\d+)/);
      const lineNo = m ? parseInt(m[1], 10) : null;
      entries.push({
        type: 'warning',
        file: lineNo != null ? currentProjectFile() : null,
        line: lineNo,
        message: line.substring(14).trim(),
      });
      trackFiles(line);
      continue;
    }

    if (line.includes('Warning:')) {
      // Package/font warnings (e.g. "Package hyperref Warning: ...")
      const m = line.match(/on input line (\d+)/);
      const lineNo = m ? parseInt(m[1], 10) : null;
      entries.push({
        type: 'warning',
        file: lineNo != null ? currentProjectFile() : null,
        line: lineNo,
        message: line.trim(),
      });
      trackFiles(line);
      continue;
    }

    // Source excerpts after an error ("l.12 \foo(" and its continuation)
    // can hold unbalanced parentheses: keep them out of the file tracking.
    if (contextLine.test(line)) { skipNext = 1; continue; }
    if (skipNext > 0) { skipNext -= 1; continue; }
    trackFiles(line);
  }

  return entries;
}
