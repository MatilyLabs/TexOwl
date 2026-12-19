import React, { useCallback, useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react';
import { EditorState, Annotation, Compartment, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, undo } from "@codemirror/commands";
import { openSearchPanel, searchKeymap } from "@codemirror/search";
import { useSettingsStore } from '../../store/settingsStore';
import { duskNight, duskLight } from "./extensions/editorTheme.js";
import { languageForFile } from "./extensions/latexLanguage.js";
import { describeCursor } from '../Layout/cursorStore.js';

// Language Intelligence imports
import { bracketMatching } from "@codemirror/language";
import { acceptCompletion, autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { lintGutter, nextDiagnostic, openLintPanel } from '@codemirror/lint';
import {
  closeEnvironmentOnEnter,
  createLatexCompletionSource,
} from './extensions/latexAutocomplete.js';
import { isGeneratedFile, latexSyntaxLinter } from './extensions/latexDiagnostics.js';
import { buildSnippet } from './toolbarSnippets.js';
import { findClickedText, wordsAround } from './syncTextMatch.js';
import ContextMenu from '../Common/ContextMenu.jsx';
import {
  CircleAlert, Clipboard, ClipboardPaste, Copy, Crosshair, Scissors, Trash2,
} from 'lucide-react';

// Marks transactions we dispatch ourselves (file loads / external syncs) so
// the update listener can tell them apart from real user edits.
const programmaticChange = Annotation.define();

// Where a jump (PDF double-click, log entry) landed: the word, briefly
// tinted in the accent colour, fading out. Cleared when another file's text
// is loaded.
// The mark of a jump stays long enough to find it after looking over from
// the PDF, and goes at once when the user clicks or types in the code.
const SYNC_FLASH_MS = 7000;
const setSyncFlash = StateEffect.define(); // value: {from, to, turn}, or null to clear
// Two classes with the same look but differently named animations, so that
// hitting the same word again restarts the fade.
const syncFlashMarks = [0, 1].map((turn) => Decoration.mark({ class: `cm-sync-flash cm-sync-flash-${turn}` }));
const syncFlashField = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    if (tr.docChanged && tr.annotation(programmaticChange)) return Decoration.none;
    // A click or keystroke in the code removes the mark. The jump itself is
    // a 'select' transaction too, but it carries the mark, so it is kept.
    const setsMark = tr.effects.some((effect) => effect.is(setSyncFlash));
    if (!setsMark && (tr.isUserEvent('select') || tr.isUserEvent('input') || tr.isUserEvent('delete'))) return Decoration.none;
    let next = marks.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setSyncFlash)) continue;
      const range = effect.value;
      next = range && range.to > range.from
        ? Decoration.set([syncFlashMarks[range.turn].range(range.from, range.to)])
        : Decoration.none;
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
const flashFrames = {
  '0%': { backgroundColor: 'rgb(var(--accent) / 0.45)' },
  '8%': { backgroundColor: 'rgb(var(--accent) / 0.35)' },
  '85%': { backgroundColor: 'rgb(var(--accent) / 0.35)' },
  '100%': { backgroundColor: 'rgb(var(--accent) / 0)' },
};
const syncFlashTheme = EditorView.baseTheme({
  '.cm-sync-flash': { borderRadius: '2px' },
  '.cm-sync-flash-0': { animation: `cm-sync-flash-0 ${SYNC_FLASH_MS}ms ease-out forwards` },
  '.cm-sync-flash-1': { animation: `cm-sync-flash-1 ${SYNC_FLASH_MS}ms ease-out forwards` },
  '@keyframes cm-sync-flash-0': flashFrames,
  '@keyframes cm-sync-flash-1': flashFrames,
});

// The first word of a line (from its first non-blank character), to mark
// when only the line of a jump is known.
function lineLead(line) {
  const text = line.text;
  const start = text.search(/\S/);
  if (start === -1) return { from: line.from, to: line.from };
  const rest = text.slice(start).search(/\s/);
  const length = Math.min(rest === -1 ? text.length - start : rest, 60);
  return { from: line.from + start, to: line.from + start + length };
}

// True when `pos` is shown inside the editor's scroll area, clear of its edges.
function inView(view, pos) {
  const coords = view.coordsAtPos(pos);
  if (!coords) return false;
  const box = view.scrollDOM.getBoundingClientRect();
  const margin = view.defaultLineHeight * 2;
  return coords.top >= box.top + margin && coords.bottom <= box.bottom - margin
    && coords.left >= box.left && coords.right <= box.right;
}

// Tab: take the highlighted suggestion; else indent the selected lines, or
// insert one step of indentation at the cursor. (Without this, Tab moved
// the focus out of the editor.)
const INDENT = '  ';
function tabKey(view) {
  if (acceptCompletion(view)) return true;
  if (view.state.selection.ranges.some((range) => !range.empty)) return indentMore(view);
  view.dispatch(view.state.update(view.state.replaceSelection(INDENT), { scrollIntoView: true, userEvent: 'input' }));
  return true;
}

const LatexEditor = forwardRef(({
  value, onChange, onCursorChange, onJumpToPdf, completionIndex, activeFile, loadKey,
}, ref) => {
  const { theme, fontSize, wordWrap } = useSettingsStore();
  const editorRef = useRef(null);
  const viewRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const completionIndexRef = useRef(completionIndex);
  const completionSourceRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null);
  const languageRef = useRef(new Compartment());
  // Settings live in compartments, so changing them reconfigures the editor
  // in place and keeps the undo history.
  const themeCompartment = useRef(new Compartment());
  const fontCompartment = useRef(new Compartment());
  const wrapCompartment = useRef(new Compartment());
  const syncFlashTimerRef = useRef(null);
  const syncFlashTurnRef = useRef(0);
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;
  const settingsRef = useRef({ theme, fontSize, wordWrap });
  settingsRef.current = { theme, fontSize, wordWrap };
  // Each file keeps its own editor state (text, cursor, undo history) while
  // it is open in this window; `docPathRef` names the file the view shows.
  const docPathRef = useRef(null);
  const fileStatesRef = useRef(new Map());

  completionIndexRef.current = { ...(completionIndex || {}), activeFile };
  if (!completionSourceRef.current) {
    completionSourceRef.current = createLatexCompletionSource(() => completionIndexRef.current);
  }

  // Eliminate stale closures cleanly
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // The cursor goes to the parent's store, not into React state here.
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  const reportCursor = (state) => onCursorChangeRef.current?.(describeCursor(state));

  const runEditorCommand = useCallback(async (command) => {
    const view = viewRef.current;
    if (!view) return;
    if (command === 'undo') { undo(view); return; }
    if (command === 'redo') { redo(view); return; }
    if (command === 'search') { openSearchPanel(view); return; }
    if (command === 'problems') { openLintPanel(view); return; }

    const selection = view.state.selection.main;
    const selectedText = view.state.sliceDoc(selection.from, selection.to);

    if (command === 'copy' || command === 'cut') {
      if (!selectedText) return;
      try {
        await navigator.clipboard.writeText(selectedText);
        if (command === 'cut') {
          view.dispatch({ changes: { from: selection.from, to: selection.to, insert: '' } });
        }
      } catch (error) {
        console.error('[LatexEditor] Clipboard write failed:', error);
      }
      view.focus();
      return;
    }

    if (command === 'paste') {
      try {
        const text = await navigator.clipboard.readText();
        view.dispatch({
          changes: { from: selection.from, to: selection.to, insert: text },
          selection: { anchor: selection.from + text.length },
        });
      } catch (error) {
        console.error('[LatexEditor] Clipboard read failed:', error);
      }
      view.focus();
      return;
    }

    if (command === 'selectAll') {
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
      view.focus();
      return;
    }

    if (command === 'delete') {
      if (selection.empty) return;
      view.dispatch({ changes: { from: selection.from, to: selection.to, insert: '' } });
      view.focus();
      return;
    }

    const snippet = buildSnippet(command, selectedText);
    if (!snippet) return;
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert: snippet.insert },
      selection: {
        anchor: selection.from + snippet.selectFrom,
        head: selection.from + snippet.selectTo,
      },
    });
    view.focus();
  }, []);

  useImperativeHandle(ref, () => ({
    // 1-indexed line number of the primary cursor
    getCursorLine: () => {
      if (!viewRef.current) return 1;
      const state = viewRef.current.state;
      return state.doc.lineAt(state.selection.main.head).number;
    },
    replaceSelection: (text) => {
      if (viewRef.current) {
        const selection = viewRef.current.state.selection.main;
        viewRef.current.dispatch({
          changes: { from: selection.from, to: selection.to, insert: text }
        });
      }
    },
    insertAtCursor: (text) => {
       if (viewRef.current) {
        const selection = viewRef.current.state.selection.main;
        viewRef.current.dispatch({
          changes: { from: selection.to, to: selection.to, insert: text }
        });
       }
    },
    runCommand: runEditorCommand,
    // Scroll to a specific character offset; optionally select `selectLen` chars
    scrollToChar: (charPos, selectLen = 0) => {
      if (!viewRef.current) return;
      const view = viewRef.current;
      const docLength = view.state.doc.length;
      const pos = Math.max(0, Math.min(charPos, docLength));
      const anchor = pos;
      const head = selectLen > 0 ? Math.min(pos + selectLen, docLength) : pos;
      view.dispatch({
        selection: { anchor, head },
        scrollIntoView: true,
        effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 80 })
      });
      view.focus();
    },
    // Go to a 1-indexed line (SyncTeX jumps, log entries). With `clicked`
    // (the word double-clicked in the PDF and its neighbours) the cursor
    // goes to that word when it is found near the line. The target is
    // marked briefly and scrolled to the middle unless it is already in
    // view, in one transaction.
    scrollToLine: (lineNum, clicked = null) => {
      if (!viewRef.current) return;
      const view = viewRef.current;
      const doc = view.state.doc;
      const lineInfo = doc.line(Math.max(1, Math.min(Math.round(lineNum) || 1, doc.lines)));
      const word = clicked ? findClickedText(doc.toString(), lineInfo.number, clicked) : null;
      const target = word || lineLead(lineInfo);
      syncFlashTurnRef.current ^= 1;
      view.focus();
      view.dispatch({
        selection: { anchor: target.from },
        effects: [
          setSyncFlash.of({ ...target, turn: syncFlashTurnRef.current }),
          ...(inView(view, target.from) ? [] : [EditorView.scrollIntoView(target.from, { y: 'center', xMargin: 80 })]),
        ],
        userEvent: 'select',
      });
      clearTimeout(syncFlashTimerRef.current);
      syncFlashTimerRef.current = setTimeout(() => {
        if (viewRef.current === view) view.dispatch({ effects: setSyncFlash.of(null) });
      }, SYNC_FLASH_MS + 100);
    },
    // The cursor's line and the words around it (for a jump to the PDF).
    getCursorContext: () => {
      const view = viewRef.current;
      if (!view) return null;
      const { doc, selection } = view.state;
      const head = selection.main.head;
      const line = doc.lineAt(head);
      const from = doc.line(Math.max(1, line.number - 1)).from;
      const to = doc.line(Math.min(doc.lines, line.number + 1)).to;
      return { line: line.number, words: wordsAround(doc.sliceString(from, to), head - from) };
    },
  }), [runEditorCommand]);

  useEffect(() => () => clearTimeout(syncFlashTimerRef.current), []);

  const themeExtension = (name) => (name === 'light' ? duskLight : duskNight);
  const fontExtension = (size) => EditorView.theme({ "&": { fontSize: `${size}px` } });
  const wrapExtension = (on) => (on ? EditorView.lineWrapping : []);

  // Everything an editor state needs; compartments start at the current settings.
  const buildExtensions = (filePath) => {
    const { theme: t, fontSize: f, wordWrap: w } = settingsRef.current;
    return [
      lineNumbers(),
      history(),
      keymap.of([
        { key: 'Enter', run: closeEnvironmentOnEnter },
        // Ctrl+Enter compiles and Ctrl+S saves (window listeners in
        // EditorView); claim them here so the editor's own bindings (Ctrl+Enter
        // inserts a blank line) and the browser's "Save page" do not also run.
        { key: 'Mod-Enter', run: () => true },
        { key: 'Mod-s', run: () => true },
        { key: 'Tab', run: tabKey, shift: indentLess },
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        { key: 'Mod-Shift-l', run: openLintPanel },
        { key: 'F8', run: nextDiagnostic },
      ]),
      fontCompartment.current.of(fontExtension(f)),
      languageRef.current.of(languageForFile(filePath)),
      autocompletion({
        override: [completionSourceRef.current],
        activateOnTyping: true,
        activateOnTypingDelay: 75,
      }),
      closeBrackets(),
      bracketMatching(),
      isGeneratedFile(filePath) ? [] : latexSyntaxLinter,
      lintGutter(),
      syncFlashField,
      syncFlashTheme,
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged) reportCursor(update.state);
        if (!update.docChanged || !onChangeRef.current) return;
        // Skip our own programmatic syncs — reporting them as edits would
        // schedule an autosave of freshly LOADED content (and worse,
        // clobber the debounce for the previous file's real edits).
        const isProgrammatic = update.transactions.some(
          (tr) => tr.annotation(programmaticChange),
        );
        if (!isProgrammatic) {
          onChangeRef.current(update.state.doc.toString());
        }
      }),
      themeCompartment.current.of(themeExtension(t)),
      wrapCompartment.current.of(wrapExtension(w)),
    ];
  };

  // Bring a state made earlier up to the current settings and file type.
  const reconfigureEffects = (filePath) => {
    const { theme: t, fontSize: f, wordWrap: w } = settingsRef.current;
    return [
      themeCompartment.current.reconfigure(themeExtension(t)),
      fontCompartment.current.reconfigure(fontExtension(f)),
      wrapCompartment.current.reconfigure(wrapExtension(w)),
      languageRef.current.reconfigure(languageForFile(filePath)),
      // A jump mark left in the parked state would flash again on return.
      setSyncFlash.of(null),
    ];
  };

  // Create the view once.
  useEffect(() => {
    if (!editorRef.current) return undefined;
    const view = new EditorView({
      state: EditorState.create({ doc: value || '', extensions: buildExtensions(activeFileRef.current) }),
      parent: editorRef.current,
    });
    viewRef.current = view;
    docPathRef.current = value !== undefined ? activeFileRef.current : null;
    reportCursor(view.state);
    const fileStates = fileStatesRef.current;
    return () => {
      onCursorChangeRef.current?.(null);
      view.destroy();
      viewRef.current = null;
      fileStates.clear();
    };
  }, []);

  // Settings changes reconfigure in place (undo history is kept).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeCompartment.current.reconfigure(themeExtension(theme)),
        fontCompartment.current.reconfigure(fontExtension(fontSize)),
        wrapCompartment.current.reconfigure(wrapExtension(wordWrap)),
      ],
    });
  }, [theme, fontSize, wordWrap]);

  // New text from the parent: either another file was loaded, or the open
  // file was reloaded from disk. Edits typed here come back equal and are
  // ignored.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || value === undefined) return;
    const currentDoc = view.state.doc.toString();
    const filePath = activeFileRef.current;

    if (filePath !== docPathRef.current) {
      // Switched files: park the old file's state, show the new file's.
      if (docPathRef.current != null) {
        const states = fileStatesRef.current;
        states.delete(docPathRef.current);
        states.set(docPathRef.current, view.state);
        while (states.size > 30) states.delete(states.keys().next().value);
      }
      const parked = fileStatesRef.current.get(filePath);
      if (parked && parked.doc.toString() === value) {
        view.setState(parked);
        view.dispatch({
          effects: [
            ...reconfigureEffects(filePath),
            EditorView.scrollIntoView(parked.selection.main.head, { y: 'center' }),
          ],
        });
      } else {
        view.setState(EditorState.create({ doc: value, extensions: buildExtensions(filePath) }));
      }
      docPathRef.current = filePath;
      reportCursor(view.state); // setState does not reach the update listener
      return;
    }

    if (value !== currentDoc) {
      // Same file, new text from disk (history restore, "load their version").
      // A fresh state: the old undo steps belong to text that is gone.
      view.setState(EditorState.create({ doc: value, extensions: buildExtensions(filePath) }));
      reportCursor(view.state);
    }
    // loadKey: a load of another file whose text equals the current one must
    // still swap documents, or the two files would share one undo history.
  }, [value, loadKey]);

  const hasSelection = contextMenu?.hasSelection;
  const contextItems = [
    { label: 'Cut', shortcut: 'Ctrl X', icon: <Scissors size={14} />, disabled: !hasSelection, onClick: () => runEditorCommand('cut') },
    { label: 'Copy', shortcut: 'Ctrl C', icon: <Copy size={14} />, disabled: !hasSelection, onClick: () => runEditorCommand('copy') },
    { label: 'Paste', shortcut: 'Ctrl V', icon: <ClipboardPaste size={14} />, onClick: () => runEditorCommand('paste') },
    { label: 'Select all', shortcut: 'Ctrl A', icon: <Clipboard size={14} />, onClick: () => runEditorCommand('selectAll') },
    { label: 'Delete', icon: <Trash2 size={14} />, disabled: !hasSelection, onClick: () => runEditorCommand('delete') },
    { divider: true },
    { label: 'Show syntax problems', shortcut: 'Ctrl Shift L', icon: <CircleAlert size={14} />, onClick: () => runEditorCommand('problems') },
    ...(onJumpToPdf ? [{ label: 'Jump to location in PDF', icon: <Crosshair size={14} />, onClick: onJumpToPdf }] : []),
  ];

  return (
    <div
      className="relative h-full w-full overflow-hidden text-left text-sm font-mono"
      onContextMenu={(event) => {
        event.preventDefault();
        const selection = viewRef.current?.state.selection.main;
        setContextMenu({ x: event.clientX, y: event.clientY, hasSelection: Boolean(selection && !selection.empty) });
      }}
    >
      {/* The editor is exactly the panel's size, so CodeMirror's own scroller
          is the one that scrolls: scrollIntoView (jumps, search) and drag
          selection move it, its horizontal scrollbar sits at the bottom of
          the panel, and the gutter and the clickable text area reach the
          bottom for a short file. (Before, the editor grew with the text
          inside a scrolling box and these did not all hold.) */}
      <div ref={editorRef} className="h-full w-full [&>.cm-editor]:h-full" />
      {contextMenu && (
        <ContextMenu items={contextItems} pos={contextMenu} onClose={() => setContextMenu(null)} />
      )}
    </div>
  );
});

export default LatexEditor;
