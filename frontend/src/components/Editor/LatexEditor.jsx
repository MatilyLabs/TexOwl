import React, { useCallback, useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react';
import { EditorState, Annotation, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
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

const LatexEditor = forwardRef(({
  value, onChange, onJumpToPdf, completionIndex, activeFile,
}, ref) => {
  const { theme, fontSize, wordWrap } = useSettingsStore();
  const editorRef = useRef(null);
  const viewRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const completionIndexRef = useRef(completionIndex);
  const completionSourceRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null);
  const languageRef = useRef(new Compartment());
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;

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
    // Scroll to a 1-indexed line number
    scrollToLine: (lineNum) => {
      if (!viewRef.current) return;
      const view = viewRef.current;
      const doc = view.state.doc;
      const clampedLine = Math.max(1, Math.min(lineNum, doc.lines));
      const lineInfo = doc.line(clampedLine);
      view.dispatch({
        selection: { anchor: lineInfo.from, head: lineInfo.from },
        scrollIntoView: true,
        effects: EditorView.scrollIntoView(lineInfo.from, { y: 'start', yMargin: 80 })
      });
      view.focus();
    }
  }), [runEditorCommand]);

  useEffect(() => {
    if (!editorRef.current) return;

    const baseTheme = EditorView.theme({
      "&": { fontSize: `${fontSize}px` }
    });

    const extensions = [
      lineNumbers(),
      history(),
      keymap.of([
        { key: 'Enter', run: closeEnvironmentOnEnter },
        ...defaultKeymap,
        ...historyKeymap,
        { key: 'Mod-Shift-l', run: openLintPanel },
        { key: 'F8', run: nextDiagnostic },
      ]),
      baseTheme,
      languageRef.current.of(languageForFile(activeFileRef.current)),
      autocompletion({
        override: [completionSourceRef.current],
        activateOnTyping: true,
        activateOnTypingDelay: 75,
      }),
      closeBrackets(),
      bracketMatching(),
      latexSyntaxLinter,
      lintGutter(),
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
      })
    ];

    extensions.push(theme === 'light' ? duskLight : duskNight);

    if (wordWrap) {
      extensions.push(EditorView.lineWrapping);
    }

    const startState = EditorState.create({
      doc: viewRef.current ? viewRef.current.state.doc.toString() : (value || ""),
      extensions
    });

    // Destroy previous instance to hot-swap extensions
    if (viewRef.current) {
        viewRef.current.destroy();
    }

    const view = new EditorView({
      state: startState,
      parent: editorRef.current
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [theme, fontSize, wordWrap]);

  // .bib files get the BibTeX tokenizer; everything else is LaTeX.
  useEffect(() => {
    if (!viewRef.current) return;
    viewRef.current.dispatch({
      effects: languageRef.current.reconfigure(languageForFile(activeFile)),
    });
  }, [activeFile]);

  useEffect(() => {
    if (!viewRef.current || value === undefined) return;

    const currentDoc = viewRef.current.state.doc.toString();
    if (value !== currentDoc) {
      viewRef.current.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
        annotations: programmaticChange.of(true),
      });
    }
  }, [value]);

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
