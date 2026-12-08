import React, { useCallback, useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react';
import { EditorState, Annotation, Compartment, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { openSearchPanel, searchKeymap } from "@codemirror/search";
import { useSettingsStore } from '../../store/settingsStore';
import { duskNight, duskLight } from "./extensions/editorTheme.js";
import { languageForFile } from "./extensions/latexLanguage.js";

// Language Intelligence imports
import { bracketMatching } from "@codemirror/language";
import { autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { lintGutter, nextDiagnostic, openLintPanel } from '@codemirror/lint';
import {
  closeEnvironmentOnEnter,
  createLatexCompletionSource,
} from './extensions/latexAutocomplete.js';
import { latexSyntaxLinter } from './extensions/latexDiagnostics.js';
import ContextMenu from '../Common/ContextMenu.jsx';
import {
  CircleAlert, Clipboard, ClipboardPaste, Copy, Crosshair, Scissors, Trash2,
} from 'lucide-react';

// Marks transactions we dispatch ourselves (file loads / external syncs) so
// the update listener can tell them apart from real user edits.
const programmaticChange = Annotation.define();

// SyncTeX target line: a teal band that marks where a PDF double-click
// landed, then fades. Cleared when another file's text is loaded.
const SYNC_LINE_MS = 4000;
const setSyncLine = StateEffect.define(); // value: line start position, or null to clear
const syncLineMark = Decoration.line({ class: 'cm-sync-line' });
const syncLineField = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    if (tr.docChanged && tr.annotation(programmaticChange)) return Decoration.none;
    let next = marks.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setSyncLine)) {
        next = effect.value == null ? Decoration.none : Decoration.set([syncLineMark.range(effect.value)]);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
const syncLineTheme = EditorView.baseTheme({
  '.cm-line.cm-sync-line': {
    animation: `cm-sync-line-flash ${SYNC_LINE_MS}ms ease-out forwards`,
  },
  '@keyframes cm-sync-line-flash': {
    '0%': { backgroundColor: 'rgba(47, 191, 160, 0.42)', boxShadow: 'inset 4px 0 0 #2FBFA0' },
    '12%': { backgroundColor: 'rgba(47, 191, 160, 0.3)', boxShadow: 'inset 4px 0 0 #2FBFA0' },
    '75%': { backgroundColor: 'rgba(47, 191, 160, 0.28)', boxShadow: 'inset 4px 0 0 #2FBFA0' },
    '100%': { backgroundColor: 'rgba(47, 191, 160, 0)', boxShadow: 'inset 4px 0 0 rgba(47, 191, 160, 0)' },
  },
});

const LatexEditor = forwardRef(({
  value, onChange, onJumpToPdf, completionIndex, activeFile, loadKey,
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
  const syncLineTimerRef = useRef(null);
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

    const snippets = {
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
    const snippet = snippets[command];
    if (!snippet) return;

    const [before, after, placeholder] = snippet;
    const inner = selectedText || placeholder;
    view.dispatch({
      changes: {
        from: selection.from,
        to: selection.to,
        insert: `${before}${inner}${after}`,
      },
      selection: {
        anchor: selection.from + before.length,
        head: selection.from + before.length + inner.length,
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
    // Scroll to a 1-indexed line number and mark it (SyncTeX jumps)
    scrollToLine: (lineNum) => {
      if (!viewRef.current) return;
      const view = viewRef.current;
      const doc = view.state.doc;
      const clampedLine = Math.max(1, Math.min(lineNum, doc.lines));
      const lineInfo = doc.line(clampedLine);
      view.dispatch({
        selection: { anchor: lineInfo.from, head: lineInfo.from },
        effects: [
          setSyncLine.of(null), // restart the flash when the same line is hit again
          EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
        ],
      });
      view.dispatch({ effects: setSyncLine.of(lineInfo.from) });
      clearTimeout(syncLineTimerRef.current);
      syncLineTimerRef.current = setTimeout(() => {
        if (viewRef.current === view) view.dispatch({ effects: setSyncLine.of(null) });
      }, SYNC_LINE_MS + 100);
      view.focus();
    }
  }), [runEditorCommand]);

  useEffect(() => () => clearTimeout(syncLineTimerRef.current), []);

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
      latexSyntaxLinter,
      lintGutter(),
      syncLineField,
      syncLineTheme,
      EditorView.updateListener.of((update) => {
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
    const fileStates = fileStatesRef.current;
    return () => {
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
      return;
    }

    if (value !== currentDoc) {
      // Same file, new text from disk (history restore, "load their version").
      // A fresh state: the old undo steps belong to text that is gone.
      view.setState(EditorState.create({ doc: value, extensions: buildExtensions(filePath) }));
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
    { label: 'Jump to location in PDF', icon: <Crosshair size={14} />, onClick: onJumpToPdf },
  ];

  return (
    <div
      className="relative h-full w-full overflow-y-auto text-left text-sm font-mono [&>.cm-editor]:h-full [&>.cm-editor]:w-full"
      onContextMenu={(event) => {
        event.preventDefault();
        const selection = viewRef.current?.state.selection.main;
        setContextMenu({ x: event.clientX, y: event.clientY, hasSelection: Boolean(selection && !selection.empty) });
      }}
    >
      <div ref={editorRef} className="h-full w-full" />
      {contextMenu && (
        <ContextMenu items={contextItems} pos={contextMenu} onClose={() => setContextMenu(null)} />
      )}
    </div>
  );
});

export default LatexEditor;
