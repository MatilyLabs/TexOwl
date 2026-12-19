import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { countWords } from '../Editor/wordCount.js';

const COMPILER_NAMES = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' };

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The cursor lives in its own store, so this small component re-renders on
// a cursor move and the editor screen does not.
function CursorPosition({ store }) {
  const cursor = useSyncExternalStore(store.subscribe, store.get);
  if (!cursor) return null;
  return (
    <span className="whitespace-nowrap tabular-nums" title="Line and column of the cursor">
      Ln {cursor.line}, Col {cursor.col}
      {cursor.selected > 0 && <span className="text-accent"> ({cursor.selected.toLocaleString()} selected)</span>}
    </span>
  );
}

// Counting is a few regular expressions over the whole file, so it waits for
// a pause in typing instead of running on every keystroke.
function WordCount({ content }) {
  const [text, setText] = useState(content);
  useEffect(() => {
    const timer = setTimeout(() => setText(content), 400);
    return () => clearTimeout(timer);
  }, [content]);
  const words = useMemo(() => countWords(text), [text]);
  return (
    <span className="hidden sm:inline whitespace-nowrap tabular-nums" title="Words in this file. Commands, comments and maths are not counted.">
      {words.toLocaleString()} {words === 1 ? 'word' : 'words'}
    </span>
  );
}

export default function StatusBar({
  cursorStore,
  showCursor = true,
  content,
  showWords = false,
  unsaved = false,
  lastSaved = null,
  saveProblem = null,
  saveRetrying = true,
  compiling = false,
  compileFailed = false,
  compiled = false,
  logs = [],
  compiler,
  onShowLog,
}) {
  let save;
  if (saveProblem) {
    save = {
      text: saveRetrying ? 'Not saved, retrying' : 'Not saved',
      tone: 'text-danger font-semibold',
      title: saveRetrying
        ? `${saveProblem} TexOwl keeps your text and tries again.`
        : `${saveProblem} The text stays in the editor, but it is not in the file.`,
    };
  } else if (unsaved) {
    save = { text: 'Unsaved changes', tone: 'text-muted', title: 'Autosave writes your edits to the file in a moment.' };
  } else {
    save = {
      text: 'Saved',
      tone: 'text-muted',
      title: lastSaved
        ? `Last saved at ${new Date(lastSaved).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : 'Everything is in the file.',
    };
  }

  const errors = logs.filter((log) => log.type === 'error').length;
  const warnings = logs.filter((log) => log.type === 'warning').length;
  let build = null;
  if (compiling) {
    build = { text: 'Compiling…', tone: 'text-accent' };
  } else if (compiled && compileFailed) {
    build = { text: errors > 0 ? `Compile failed, ${plural(errors, 'error')}` : 'Compile failed', tone: 'text-danger font-semibold' };
  } else if (compiled) {
    build = { text: warnings > 0 ? `Compiled, ${plural(warnings, 'warning')}` : 'Compiled', tone: 'text-muted' };
  }
  const canOpenLog = Boolean(onShowLog && logs.length > 0 && !compiling);

  return (
    <footer className="flex h-[26px] flex-shrink-0 items-center justify-between gap-4 overflow-hidden border-t border-line bg-panel px-3 text-[11px] leading-none text-muted select-none">
      <div className="flex min-w-0 items-center gap-4 whitespace-nowrap">
        <span aria-live="polite" className="flex min-w-0 items-center gap-4">
          <span className={save.tone} title={save.title}>{save.text}</span>
          {build && (canOpenLog ? (
            <button
              type="button"
              onClick={onShowLog}
              title="Show the compilation log"
              className={`${build.tone} truncate rounded hover:text-ink hover:underline focus:outline-none focus-visible:ring-1 focus-visible:ring-accent`}
            >
              {build.text}
            </button>
          ) : (
            <span className={`${build.tone} truncate`}>{build.text}</span>
          ))}
        </span>
      </div>
      <div className="flex flex-shrink-0 items-center gap-4">
        {showCursor && <CursorPosition store={cursorStore} />}
        {showWords && <WordCount content={content} />}
        {compiler && (
          <span className="hidden md:inline whitespace-nowrap" title="The project's LaTeX engine (change it in the project settings)">
            {COMPILER_NAMES[compiler] || compiler}
          </span>
        )}
      </div>
    </footer>
  );
}
