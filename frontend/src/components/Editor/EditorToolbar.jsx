import React from 'react';
import {
  Bold, BookOpen, Crosshair, Heading, ImagePlus, Italic, Link,
  Check, ChevronDown, Columns2, ExternalLink, FileCode2, FileType2,
  ImageOff, List, Maximize2, Play, Redo2, RefreshCw, Save, Search, Settings, Sigma, Square, Table2, Undo2, X,
} from 'lucide-react';
import { useSettingsStore } from '../../store/settingsStore.js';

const editorActions = [
  { command: 'undo', label: 'Undo', icon: Undo2 },
  { command: 'redo', label: 'Redo', icon: Redo2 },
  { command: 'section', label: 'Insert section', icon: Heading },
  { command: 'bold', label: 'Bold', icon: Bold },
  { command: 'italic', label: 'Italic', icon: Italic },
  { command: 'math', label: 'Insert inline math', icon: Sigma },
  { command: 'link', label: 'Insert link', icon: Link },
  { command: 'citation', label: 'Insert citation', icon: BookOpen },
  { command: 'figure', label: 'Insert figure', icon: ImagePlus },
  { command: 'table', label: 'Insert table', icon: Table2 },
  { command: 'list', label: 'Insert list', icon: List },
  { command: 'search', label: 'Search file', icon: Search },
];

const layoutOptions = [
  { value: 'split', label: 'Split workspace', icon: Columns2 },
  { value: 'source', label: 'Source only', icon: FileCode2 },
  { value: 'pdf', label: 'PDF only', icon: FileType2 },
];

export default function EditorToolbar({
  onCompile, onStopCompile, onCompileDraft, onCompileScope, onCompileClean, onSave, onJumpToPdf, onEditorCommand,
  lastSaved, saveProblem = null, saveRetrying = true, compileFailed = false, compiling, previewIsDraft = false, previewScope = null,
  currentCompileScope = null, compileScopeCount = 0, compileScopeReason = null,
  workspaceMode = 'split', onWorkspaceModeChange,
  focusMode = false, onFocusModeChange, onOpenPdf,
}) {
  const [showSettings, setShowSettings] = React.useState(false);
  const [showLayout, setShowLayout] = React.useState(false);
  const [showCompileMenu, setShowCompileMenu] = React.useState(false);
  const layoutRef = React.useRef(null);
  const compileRef = React.useRef(null);
  const { theme, setTheme, fontSize, setFontSize, wordWrap, setWordWrap, autoCompile, setAutoCompile } = useSettingsStore();

  React.useEffect(() => {
    const closeOutside = (event) => {
      if (layoutRef.current && !layoutRef.current.contains(event.target)) setShowLayout(false);
      if (compileRef.current && !compileRef.current.contains(event.target)) setShowCompileMenu(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setShowLayout(false);
        setShowCompileMenu(false);
      }
    };
    document.addEventListener('mousedown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  return (
    <div className="bg-chrome border-b border-line h-10 flex items-center px-2 justify-between space-x-2 z-[40] flex-shrink-0 relative text-ink">
      <div className="flex items-center min-w-0 overflow-hidden">
        {workspaceMode === 'pdf' ? (
          <span className="px-3 text-xs font-bold uppercase tracking-wider text-muted">PDF preview</span>
        ) : (<>
        <button
          onClick={onSave}
          title="Manual Save"
          className="flex items-center gap-1.5 px-3 py-1 text-sm font-medium text-muted hover:text-ink hover:bg-sel rounded transition"
        >
          <Save size={14} /> Save
        </button>
        {saveProblem ? (
          <span
            role="alert"
            title={saveRetrying
              ? `${saveProblem} TexOwl keeps your text and tries again.`
              : `${saveProblem} The text stays in the editor, but it is not in the file.`}
            className="ml-2 rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-danger"
          >
            {saveRetrying ? 'Not saved · retrying' : 'Not saved'}
          </span>
        ) : lastSaved && (
          <span className="text-[10px] text-good font-bold ml-2 opacity-80 hidden sm:inline-block uppercase tracking-wider">
            Saved {new Date(lastSaved).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
        <div className="h-5 w-px bg-line mx-1.5 flex-shrink-0" />
        <div className="flex items-center min-w-0 overflow-x-auto no-scrollbar" aria-label="Editor tools">
          {editorActions.map(({ command, label, icon: Icon }) => (
            <button
              key={command}
              onClick={() => onEditorCommand?.(command)}
              title={label}
              aria-label={label}
              className="p-1.5 flex-shrink-0 text-muted hover:text-ink hover:bg-sel rounded transition-colors"
            >
              <Icon size={14} />
            </button>
          ))}
        </div>
        </>)}
      </div>

      <div className="flex items-center gap-2">
        {compileFailed && !compiling && workspaceMode === 'source' && (
          <button
            onClick={() => onWorkspaceModeChange?.('split')}
            title="The last compile ended with errors. Show the PDF pane, where the log is."
            className="rounded-full border border-danger/40 bg-danger/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-danger transition-colors hover:bg-danger/20"
          >
            Compile failed · show log
          </button>
        )}
        {previewScope && (
          <span
            title={`Partial preview: ${previewScope.path}`}
            className="hidden max-w-48 items-center truncate rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-accent lg:inline-flex"
          >
            Partial · {previewScope.label}
          </span>
        )}
        {previewIsDraft && (
          <span className="hidden rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-warn lg:inline-flex">
            Draft preview
          </span>
        )}
        <div className="relative" ref={layoutRef}>
          <button
            onClick={() => setShowLayout((current) => !current)}
            aria-haspopup="menu"
            aria-expanded={showLayout}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-bold transition-colors ${showLayout ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:bg-sel hover:text-ink'}`}
            title="Workspace layout"
          >
            <Columns2 size={14} /> Layout <ChevronDown size={11} />
          </button>
          {showLayout && (
            <div role="menu" className="absolute right-0 top-9 z-[70] w-64 overflow-hidden rounded-xl border border-line bg-panel py-1.5 shadow-2xl">
              <div className="px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-muted">Workspace layout</div>
              {layoutOptions.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  role="menuitem"
                  onClick={() => { onWorkspaceModeChange?.(value); setShowLayout(false); }}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm font-medium text-muted transition-colors hover:bg-sel hover:text-ink"
                >
                  <Icon size={15} /> <span className="flex-1">{label}</span>
                  {workspaceMode === value && <Check size={14} className="text-accent" />}
                </button>
              ))}
              <div className="mx-2 my-1 h-px bg-line" />
              <button
                role="menuitem"
                onClick={() => { onOpenPdf?.(); setShowLayout(false); }}
                className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm font-medium text-muted transition-colors hover:bg-sel hover:text-ink"
              >
                <ExternalLink size={15} /> Open PDF separately
              </button>
              <button
                role="menuitem"
                onClick={() => { onFocusModeChange?.(!focusMode); setShowLayout(false); }}
                className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm font-medium text-muted transition-colors hover:bg-sel hover:text-ink"
              >
                <Maximize2 size={15} /> <span className="flex-1">Focus mode</span>
                <span className="text-[10px] text-muted/70">Ctrl Shift M</span>
                {focusMode && <Check size={14} className="text-accent" />}
              </button>
            </div>
          )}
        </div>

        {onJumpToPdf && workspaceMode !== 'pdf' && (
          <button
            onClick={onJumpToPdf}
            title="Jump to this line in the PDF (Ctrl+Alt+J)"
            className="p-1.5 text-muted hover:text-ink hover:bg-sel rounded transition"
          >
            <Crosshair size={16} />
          </button>
        )}
        <div className="relative">
          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`p-1.5 text-muted hover:text-ink rounded transition ${showSettings ? 'bg-sel' : 'hover:bg-sel'}`}
            title="Editor Settings"
          >
            <Settings size={16} />
          </button>

          {showSettings && (
            <div className="absolute top-9 right-0 w-64 bg-panel rounded-lg shadow-2xl border border-line p-4 z-50">
              <div className="flex justify-between items-center mb-4 border-b border-line pb-2">
                <h3 className="font-bold text-accent text-xs uppercase tracking-widest">Preferences</h3>
                <button onClick={() => setShowSettings(false)} className="text-muted hover:text-ink"><X size={14}/></button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-[10px] font-bold text-muted mb-1 uppercase tracking-wider">Theme</label>
                  <select
                    value={theme}
                    onChange={(e) => setTheme(e.target.value)}
                    className="w-full text-xs rounded bg-chrome border border-line text-ink p-2 focus:ring-1 focus:ring-accent outline-none"
                  >
                    <option value="dark">Midnight Harbor (dark)</option>
                    <option value="light">Porcelain (light)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-muted mb-1 uppercase tracking-wider">Font Size: {fontSize}px</label>
                  <input
                    type="range" min="10" max="24" step="1"
                    value={fontSize}
                    onChange={(e) => setFontSize(Number(e.target.value))}
                    className="w-full accent-accent"
                  />
                </div>

                <div className="flex items-center mt-2">
                  <input
                    type="checkbox" id="wordwrap"
                    checked={wordWrap}
                    onChange={(e) => setWordWrap(e.target.checked)}
                    className="rounded mr-2 accent-accent"
                  />
                  <label htmlFor="wordwrap" className="text-xs text-muted cursor-pointer">Enable Word Wrap</label>
                </div>

                <div className="flex items-center mt-2">
                  <input
                    type="checkbox" id="autocompile"
                    checked={autoCompile}
                    onChange={(e) => setAutoCompile(e.target.checked)}
                    className="rounded mr-2 accent-accent"
                  />
                  <label htmlFor="autocompile" className="text-xs text-muted cursor-pointer">Auto compile after save</label>
                </div>

              </div>
            </div>
          )}
        </div>

        <div className="relative" ref={compileRef}>
          <div className="flex overflow-hidden rounded shadow-lg shadow-accent/10">
            {compiling && onStopCompile ? (
              <button
                onClick={onStopCompile}
                title="Stop this compile"
                className="flex items-center gap-1.5 bg-accent px-5 py-1 text-sm font-bold uppercase tracking-tight text-accent-ink transition hover:bg-accent-hi"
              >
                <Square size={12} fill="currentColor" /> Stop
              </button>
            ) : (
              <button
                onClick={onCompile}
                disabled={compiling}
                className="flex items-center gap-1.5 bg-accent px-5 py-1 text-sm font-bold uppercase tracking-tight text-accent-ink transition hover:bg-accent-hi disabled:cursor-wait disabled:opacity-60"
              >
                <Play size={14} fill="currentColor" /> {compiling ? 'Compiling' : 'Compile'}
              </button>
            )}
            <button
              onClick={() => setShowCompileMenu((current) => !current)}
              disabled={compiling}
              aria-label="Compile options"
              aria-haspopup="menu"
              aria-expanded={showCompileMenu}
              className="border-l border-accent-ink/20 bg-accent px-2 text-accent-ink transition hover:bg-accent-hi disabled:cursor-wait disabled:opacity-60"
              title="Compile options"
            >
              <ChevronDown size={13} />
            </button>
          </div>

          {showCompileMenu && (
            <div role="menu" className="absolute right-0 top-9 z-[70] w-80 overflow-hidden rounded-xl border border-line bg-panel py-1.5 shadow-2xl">
              <div className="px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-muted">Document scope</div>
              <button
                role="menuitem"
                onClick={() => { setShowCompileMenu(false); onCompile?.(); }}
                className="flex w-full items-start gap-3 px-4 py-2.5 text-left text-muted transition-colors hover:bg-sel hover:text-ink"
              >
                <FileCode2 size={16} className="mt-0.5 flex-shrink-0" />
                <span>
                  <span className="block text-sm font-semibold">Full document</span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted/80">Accurate PDF with every document part.</span>
                </span>
              </button>
              {currentCompileScope ? (
                <button
                  role="menuitem"
                  onClick={() => { setShowCompileMenu(false); onCompileScope?.(currentCompileScope); }}
                  className="flex w-full items-start gap-3 px-4 py-2.5 text-left text-muted transition-colors hover:bg-sel hover:text-ink"
                >
                  <BookOpen size={16} className="mt-0.5 flex-shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">Current part · {currentCompileScope.label}</span>
                    <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted/80">
                      {currentCompileScope.kind === 'input' ? 'Input-based part' : 'Include-based part'} {'\u00b7'} {currentCompileScope.path}
                    </span>
                  </span>
                </button>
              ) : (
                <div className="mx-3 my-1 rounded-lg border border-line bg-well/50 px-3 py-2 text-[11px] leading-4 text-muted">
                  {compileScopeCount > 0
                    ? `Open a file inside one of the ${compileScopeCount} detected document parts to compile only that part.`
                    : (compileScopeReason || 'Add major parts with \\include{...} or body-level \\input{...} files to enable partial compilation.')}
                </div>
              )}
              <div className="mx-2 my-1 h-px bg-line" />
              <div className="px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-muted">Fast previews</div>
              <button
                role="menuitem"
                onClick={() => { setShowCompileMenu(false); onCompileDraft?.(); }}
                className="flex w-full items-start gap-3 px-4 py-2.5 text-left text-muted transition-colors hover:bg-sel hover:text-ink"
              >
                <ImageOff size={16} className="mt-0.5 flex-shrink-0" />
                <span>
                  <span className="block text-sm font-semibold">Draft compile</span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted/80">Use image placeholders for a faster preview.</span>
                </span>
              </button>
              {currentCompileScope && (
                <button
                  role="menuitem"
                  onClick={() => { setShowCompileMenu(false); onCompileScope?.(currentCompileScope, { draft: true }); }}
                  className="flex w-full items-start gap-3 px-4 py-2.5 text-left text-muted transition-colors hover:bg-sel hover:text-ink"
                >
                  <ImageOff size={16} className="mt-0.5 flex-shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">Current part · Draft graphics</span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted/80">Lowest-memory preview for {currentCompileScope.label}.</span>
                  </span>
                </button>
              )}
              {onCompileClean && (
                <button
                  role="menuitem"
                  onClick={() => { setShowCompileMenu(false); onCompileClean(); }}
                  className="flex w-full items-start gap-3 px-4 py-2.5 text-left text-muted transition-colors hover:bg-sel hover:text-ink"
                >
                  <RefreshCw size={16} className="mt-0.5 flex-shrink-0" />
                  <span>
                    <span className="block text-sm font-semibold">Recompile from scratch</span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted/80">Clear cached build files and compile normally.</span>
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
