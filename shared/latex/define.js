/**
 * Parsers for the compact data format used by the command, environment and
 * package lists. Plain ES module, no dependencies.
 *
 * Command lines:   label | detail | arguments
 *   "#@ name" starts a package section: the name is appended to every detail
 *   below it in parentheses. A bare "#@" returns to kernel commands (no
 *   suffix). Any other line starting with "#" is a comment.
 *   Arguments are written as {name}, [name] or <name>; each group becomes a
 *   snippet field, so "{numerator}{denominator}" gives "{${numerator}}{${denominator}}".
 *
 * Environment lines: name | detail
 */

const GROUP = /\{([^{}]*)\}|\[([^[\]{}]*)\]|<([^<>{}]*)>/g;

export function argumentsToSnippet(args) {
  return args.replace(GROUP, (whole, brace, square, angle) => {
    if (brace !== undefined) return `{\${${brace}}}`;
    if (square !== undefined) return `[\${${square}}]`;
    return `<\${${angle}}>`;
  });
}

function sectionLines(text) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function parseCommands(text) {
  const result = [];
  let section = '';
  for (const line of sectionLines(text)) {
    if (line.startsWith('#@')) {
      section = line.slice(2).trim();
      continue;
    }
    if (line.startsWith('#')) continue;
    const [label, detail, args] = line.split(' | ').map((part) => part.trim());
    const entry = { label, detail: section ? `${detail} (${section})` : detail };
    if (args) entry.snippet = label + argumentsToSnippet(args);
    result.push(entry);
  }
  return result;
}

export function parseEnvironments(text) {
  const result = [];
  let section = '';
  for (const line of sectionLines(text)) {
    if (line.startsWith('#@')) {
      section = line.slice(2).trim();
      continue;
    }
    if (line.startsWith('#')) continue;
    const [label, detail] = line.split(' | ').map((part) => part.trim());
    result.push({ label, detail: section ? `${detail} (${section})` : detail });
  }
  return result;
}

/** "name | detail" lines, no sections. Returns [{ name, detail }]. */
export function parseNamedList(text) {
  return sectionLines(text).map((line) => {
    const [name, detail] = line.split(' | ').map((part) => part.trim());
    return { name, detail };
  });
}
