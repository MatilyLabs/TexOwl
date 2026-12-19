// The editor's cursor position, kept outside React state. The editor reports
// it on every keystroke; only the status bar listens, so typing does not
// re-render the editor screen.

/** Line, column (both 1-based) and number of selected characters of an editor state. */
export function describeCursor(state) {
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  return {
    line: line.number,
    col: range.head - line.from + 1,
    selected: range.to - range.from,
  };
}

export function createCursorStore() {
  let value = null; // null while no text editor is open
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      const same = next === value
        || (next && value && next.line === value.line && next.col === value.col && next.selected === value.selected);
      if (same) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
