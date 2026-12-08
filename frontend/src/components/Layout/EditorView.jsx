import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import SplitPane from './SplitPane.jsx';
import Sidebar from './Sidebar.jsx';
import LatexEditor from '../Editor/LatexEditor.jsx';
import EditorToolbar from '../Editor/EditorToolbar.jsx';
import PdfViewer from '../Preview/PdfViewer.jsx';
import CompilationLog from '../Preview/CompilationLog.jsx';
import MissingPackagesCard from '../Preview/MissingPackagesCard.jsx';
import api from '../../services/api.js';
import { editorClientId, projectFileUrl } from '../../services/files.js';
import { Menu, FileCode, Search, History, Settings, X } from 'lucide-react';
import ProjectSettingsModal from '../Projects/ProjectSettingsModal.jsx';
import { useSettingsStore } from '../../store/settingsStore.js';
import { useDialog } from '../Common/DialogProvider.jsx';
import HistoryPanel from '../History/HistoryPanel.jsx';

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp'];
const PDF_EXTS = ['.pdf'];

// "methods.tex", or "methods.tex · chapters" when another open tab has the same name
function tabLabel(tab, tabs) {
  const name = tab.split('/').pop();
  const clash = tabs.some((other) => other !== tab && other.split('/').pop() === name);
  if (!clash) return name;
  const folder = tab.includes('/') ? tab.slice(0, tab.lastIndexOf('/')) : 'project root';
  return `${name} · ${folder}`;
}

function getFileType(filePath) {
  if (!filePath) return 'text';
  const ext = filePath.slice(filePath.lastIndexOf('.')).toLowerCase();
  if (IMAGE_EXTS.includes(ext)) return 'image';
  if (PDF_EXTS.includes(ext)) return 'pdf';
  if (ext === '.eps') return 'eps'; // browsers cannot draw PostScript
  if (ext === '.otf' || ext === '.ttf') return 'font'; // used by fontspec at compile time
  return 'text';
}

// Edits not yet on disk, kept in the browser per project:
// { [path]: { content, baseVersion } }. See persistFailedSaves.
// Several windows of one project share the entry, so each window only ever
// adds or removes the paths it kept itself (`owned`), never the others'.
const unsavedKey = (projectId) => `texowl-unsaved:${projectId}`;
const isFilePath = (path) => typeof path === 'string' && path !== '' && path !== 'null' && path !== 'undefined';

function readUnsaved(projectId) {
  try {
    const value = JSON.parse(localStorage.getItem(unsavedKey(projectId)) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(
      ([path, entry]) => isFilePath(path) && typeof entry?.content === 'string',
    ));
  } catch {
    return {};
  }
}

function writeUnsaved(projectId, entries) {
  try {
    if (Object.keys(entries).length > 0) localStorage.setItem(unsavedKey(projectId), JSON.stringify(entries));
    else localStorage.removeItem(unsavedKey(projectId));
  } catch { /* storage full or blocked: the in-memory retry still runs */ }
}

/**
 * Make the kept edits of this window match `unsaved` (Map path ->
 * { content, baseVersion }): paths it kept before and no longer has are
 * removed; other windows' paths are left alone.
 */
function keepUnsaved(projectId, unsaved, owned) {
  const entries = readUnsaved(projectId);
  for (const path of owned) if (!unsaved.has(path)) delete entries[path];
  owned.clear();
  for (const [path, entry] of unsaved) {
    if (!isFilePath(path)) continue;
    entries[path] = { content: entry.content, baseVersion: entry.baseVersion ?? null };
    owned.add(path);
  }
  writeUnsaved(projectId, entries);
}

/** The project is gone: nothing kept for it can be saved anywhere. */
function dropAllUnsaved(projectId) {
  writeUnsaved(projectId, {});
}

/** The disk has this text now: stop keeping it. */
function forgetUnsaved(projectId, path, content) {
  const entries = readUnsaved(projectId);
  if (entries[path]?.content !== content) return;
  delete entries[path];
  writeUnsaved(projectId, entries);
}

export default function EditorView() {
  const { id } = useParams();
  const location = useLocation();
  const dialog = useDialog();
  const [project, setProject] = useState(null);
  const [projectLoadError, setProjectLoadError] = useState(null);
  const [showProjectSettings, setShowProjectSettings] = useState(false);
  const [openTabs, setOpenTabs] = useState([]);
  const { autoCompile } = useSettingsStore();
  const [activeFile, setActiveFile] = useState('main.tex');
  const [content, setContent] = useState('');
  // Bumped on every file load, so the editor swaps documents even when two
  // files hold identical text (otherwise undo history would leak between them).
  const [loadKey, setLoadKey] = useState(0);
  const [fileSrc, setFileSrc] = useState(null); // for image/pdf src URL
  const [loading, setLoading] = useState(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sidebarMode, setSidebarMode] = useState('source');
  const [projectContentVersion, setProjectContentVersion] = useState(0);
  const [workspaceMode, setWorkspaceMode] = useState(() => {
    const saved = localStorage.getItem('texowl-workspace-layout');
    return ['split', 'source', 'pdf'].includes(saved) ? saved : 'split';
  });
  const [focusMode, setFocusMode] = useState(false);

  const [compiling, setCompiling] = useState(false);
  const compilingRef = useRef(false);
  const setCompilingSafe = (v) => { compilingRef.current = v; setCompiling(v); };
  // Starts at 1 so a previously compiled PDF is restored when reopening a
  // project (the viewer treats a 404 fetch as "nothing yet" gracefully).
  const [pdfVersion, setPdfVersion] = useState(1);
  const [compiledFile, setCompiledFile] = useState(null);
  const [compiledDraft, setCompiledDraft] = useState(false);
  const [compiledScope, setCompiledScope] = useState(null);
  const [compileScopeInfo, setCompileScopeInfo] = useState({ scopes: [], reason: null });
  const [logs, setLogs] = useState([]);
  // Package files the last compile could not find (see MissingPackagesCard)
  const [missingFiles, setMissingFiles] = useState([]);
  const [compileCount, setCompileCount] = useState(0); // remounts the card per compile
  const [completionIndex, setCompletionIndex] = useState(null);

  const editorApiRef = useRef(null);
  const pdfViewerRef = useRef(null);
  const historyGenerationRef = useRef(0);

  const refreshCompletionIndex = useCallback(async () => {
    try {
      const res = await api.get(`/projects/${id}/files/completion-index`);
      setCompletionIndex(res.data.data);
    } catch (error) {
      console.error('Failed to load project completions', error);
    }
  }, [id]);

  // Track active file rigidly for debouncer
  const activeFileRef = useRef(activeFile);
  useEffect(() => {
    activeFileRef.current = activeFile;
  }, [activeFile]);

  // Keep the open file's tab in view when there are more tabs than fit.
  const tabStripRef = useRef(null);
  useEffect(() => {
    tabStripRef.current?.querySelector('[data-active-tab]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeFile, openTabs.length]);

  // The file whose text `content` holds right now. It is null while a file
  // is loading (when `content` still holds the previous file) and after a
  // failed load, so that text is never saved under another file's name.
  const contentPathRef = useRef(null);

  // Load project metadata (main_file, compiler, name)
  useEffect(() => {
    api.get(`/projects/${id}`)
      .then((res) => {
        const proj = res.data.data;
        setProject(proj);
        setProjectLoadError(null);
        // No main document (it was deleted): open nothing rather than a
        // made-up main.tex that does not exist.
        const main = proj.main_file || null;
        // A file opened from the computer ("Open with TexOwl") comes in the navigation state.
        const wanted = typeof location.state?.file === 'string' ? location.state.file : null;
        setActiveFile(wanted || main);
        setOpenTabs([...new Set([main, wanted].filter(Boolean))]);
        restoreKeptEdits(); // only once the project is known to exist
      })
      .catch((error) => {
        if (error.response?.status === 404) dropAllUnsaved(id);
        setProjectLoadError(error.response?.status === 404
          ? 'This project does not exist. It may have been deleted, or the link is out of date.'
          : (error.response?.data?.message || 'TexOwl could not open this project. Check that TexOwl is running, then try again.'));
      });
  }, [id]);

  useEffect(() => {
    api.get(`/projects/${id}/history/state`)
      .then((res) => { historyGenerationRef.current = res.data.data.generation || 0; })
      .catch((error) => console.error('Failed to initialize project history', error));
  }, [id]);

  const refreshCompileScopes = useCallback(async () => {
    if (!project) return;
    try {
      const res = await api.get(`/compile/${id}/scopes`, {
        params: { file: project.main_file || 'main.tex' },
      });
      setCompileScopeInfo(res.data.data || { scopes: [], reason: null });
    } catch {
      setCompileScopeInfo({ scopes: [], reason: 'Document parts could not be inspected.' });
    }
  }, [id, project]);

  useEffect(() => {
    refreshCompileScopes();
  }, [refreshCompileScopes]);

  // Opening a file adds a tab (Overleaf-style)
  const openFile = (path) => {
    setOpenTabs((tabs) => (tabs.includes(path) ? tabs : [...tabs, path]));
    setActiveFile(path);
  };

  const closeTab = (path, e) => {
    e?.stopPropagation();
    setOpenTabs((tabs) => {
      const next = tabs.filter((t) => t !== path);
      if (path === activeFile && next.length > 0) {
        const idx = tabs.indexOf(path);
        setActiveFile(next[Math.max(0, idx - 1)]);
      }
      return next.length > 0 ? next : tabs; // keep at least one tab
    });
  };

  // Tree renames/deletes must follow through into tabs + active file
  const handleFileRenamed = (oldPath, newPath, isFolder) => {
    const mapPath = (t) => {
      if (isFolder && t.startsWith(oldPath + '/')) return newPath + t.slice(oldPath.length);
      return t === oldPath ? newPath : t;
    };
    remapSavePaths(mapPath);
    activeFileRef.current = mapPath(activeFileRef.current);
    if (contentPathRef.current) contentPathRef.current = mapPath(contentPathRef.current);
    setOpenTabs((tabs) => tabs.map(mapPath));
    setActiveFile((f) => mapPath(f));
    // The server moves the main document along with the file or folder.
    if (project?.main_file && mapPath(project.main_file) !== project.main_file) {
      setProject((p) => ({ ...p, main_file: mapPath(p.main_file) }));
    }
  };

  // newMain: the main document the server chose when the old one was deleted.
  const handleFileDeleted = (path, isFolder, newMain) => {
    const gone = (t) => t === path || (isFolder && t.startsWith(path + '/'));
    dropSavesFor(gone);
    let main = project?.main_file;
    if (newMain !== undefined || (main && gone(main))) {
      main = newMain || null;
      setProject((p) => (p ? { ...p, main_file: main } : p));
      refreshCompileScopes();
    }
    setOpenTabs((tabs) => {
      const next = tabs.filter((t) => !gone(t));
      if (next.length === 0 && main) next.push(main);
      if (gone(activeFile) || next.length === 0) {
        setActiveFile(next[0] || null);
      }
      return next;
    });
  };

  const handleSetMainFile = async (path) => {
    // A chapter or section file has no \documentclass and cannot compile alone.
    try {
      const res = await api.get(projectFileUrl(id, path));
      const text = typeof res.data?.data === 'string' ? res.data.data : '';
      const withoutComments = text.replace(/(^|[^\\])%.*$/gm, '$1');
      if (!/\\documentclass\s*[[{]/.test(withoutComments)) {
        const proceed = await dialog.confirm({
          title: `Use ${path.split('/').pop()} as the main document?`,
          message: 'This file has no \\documentclass, so it looks like part of a document (a chapter or section). Compiling it on its own will fail. The main document is usually the file that has \\documentclass and \\begin{document}.',
          confirmLabel: 'Use it anyway',
          cancelLabel: 'Cancel',
        });
        if (!proceed) return;
      }
    } catch { /* could not read it: let the server decide */ }
    try {
      const res = await api.put(`/projects/${id}`, { main_file: path });
      setProject(res.data.data);
    } catch (err) {
      await dialog.alert({
        title: 'Main document not changed',
        message: err.response?.data?.message || 'Failed to set the main document.',
        tone: 'danger',
      });
    }
  };

  // Auto-save mechanisms
  const [lastSaved, setLastSaved] = useState(null);
  // Set while an edit could not be written to disk; cleared once it lands.
  const [saveProblem, setSaveProblem] = useState(null);
  const wsRef = useRef(null);
  const saveTimeoutRef = useRef(null);
  // An edit still waiting for its autosave: { path, content }
  const pendingSaveRef = useRef(null);
  // Version of the open file as this window last loaded or saved it; the
  // server refuses a save when the file changed elsewhere since then.
  const fileVersionRef = useRef({ path: null, version: null });
  // While the "changed elsewhere" question is open, edits are held back.
  const conflictOpenRef = useRef(false);
  const conflictHandlerRef = useRef(null);
  const lastSentRef = useRef(null); // { path, content } of the last save sent
  // Every save is tracked until the server confirms it. One that fails, or
  // gets no reply, keeps its text in failedSavesRef and is retried until it
  // lands; the toolbar says "Not saved" meanwhile. Nothing is dropped silently.
  const inFlightRef = useRef(new Map()); // seq -> { path, content, baseVersion, timer }
  const failedSavesRef = useRef(new Map()); // path -> { content, seq, baseVersion }
  const saveSeqRef = useRef(0);
  const retryRef = useRef({ timer: null, delay: 2000 });

  // Version of `path` an edit is based on: the open file's loaded version.
  const currentBaseVersion = (path) => (
    fileVersionRef.current.path === path ? (fileVersionRef.current.version ?? undefined) : undefined
  );

  const saveBody = (path, content, extra = {}) => ({
    content,
    baseVersion: currentBaseVersion(path),
    clientId: editorClientId,
    ...extra,
  });

  // Edits not on disk are also kept in the browser, so a reload (or a
  // backend that is down while the window closes) does not lose them.
  const ownedUnsavedRef = useRef(new Set()); // paths this window keeps (see keepUnsaved)
  const persistFailedSaves = () => {
    keepUnsaved(id, failedSavesRef.current, ownedUnsavedRef.current);
  };

  // The project was deleted (elsewhere) while open: its edits have nowhere
  // to go. Stop retrying, forget them, and say what happened.
  const projectGone = () => {
    for (const entry of inFlightRef.current.values()) clearTimeout(entry.timer);
    inFlightRef.current = new Map();
    failedSavesRef.current = new Map();
    discardPendingSave();
    clearTimeout(retryRef.current.timer);
    retryRef.current.timer = null;
    ownedUnsavedRef.current.clear();
    dropAllUnsaved(id);
    setSaveProblem(null);
    setProject(null);
    setProjectLoadError('This project was deleted, so the editor closed it. It may have been deleted in another window.');
  };

  // A save answered "not found": find out whether the whole project is gone.
  const checkProjectStillExists = () => {
    api.get(`/projects/${id}`).catch((error) => {
      if (error.response?.status === 404) projectGone();
    });
  };

  // Text of `path` that is newer than the disk: a save still on its way or
  // one that failed. A file opened again shows this, not the older disk text.
  const unsavedTextFor = (path) => {
    let latest = null;
    const failed = failedSavesRef.current.get(path);
    if (failed) latest = failed;
    for (const [seq, entry] of inFlightRef.current) {
      if (entry.path === path && (!latest || seq > latest.seq)) latest = { ...entry, seq };
    }
    return latest;
  };

  const noteSaved = (path, version) => {
    if (version && fileVersionRef.current.path === path) fileVersionRef.current.version = version;
  };

  // Save over HTTP. A 409 means the file changed elsewhere: ask what to do.
  const putFile = async (path, content, extra = {}) => {
    try {
      const res = await api.put(projectFileUrl(id, path), saveBody(path, content, extra));
      noteSaved(path, res.data?.version);
      return res;
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.conflict) {
        conflictHandlerRef.current?.({ path, content, reason: err.response.data.conflict });
      }
      throw err;
    }
  };

  const settleSave = (seq) => {
    const entry = inFlightRef.current.get(seq);
    if (!entry) return null;
    clearTimeout(entry.timer);
    inFlightRef.current.delete(seq);
    return entry;
  };

  const scheduleRetry = () => {
    const retry = retryRef.current;
    if (retry.timer) return;
    retry.timer = setTimeout(() => {
      retry.timer = null;
      retry.delay = Math.min(retry.delay * 2, 30000);
      retryFailedSaves();
    }, retry.delay);
  };

  // An edit that is not on disk: keep its text (unless a newer edit of the
  // same file is already on its way) and try again later.
  const rememberFailedSave = (seq, path, content, message, baseVersion) => {
    const failed = failedSavesRef.current.get(path);
    const newerPending = pendingSaveRef.current?.path === path;
    const newerInFlight = [...inFlightRef.current.entries()].some(([s, e]) => e.path === path && s > seq);
    if (!(failed && failed.seq > seq) && !newerPending && !newerInFlight) {
      failedSavesRef.current.set(path, { content, seq, baseVersion });
      persistFailedSaves();
    }
    setSaveProblem(message || 'TexOwl could not write the file.');
    scheduleRetry();
  };

  const saveFailed = (seq, path, content, message) => {
    const entry = settleSave(seq);
    rememberFailedSave(seq, path, content, message, entry?.baseVersion);
  };

  // A save reached the disk: an older failed save of that file is superseded.
  const saveLanded = (seq, path) => {
    settleSave(seq);
    const failed = failedSavesRef.current.get(path);
    if (failed && failed.seq <= seq) failedSavesRef.current.delete(path);
    // Also drops a copy kept while leaving: the disk now has newer text.
    persistFailedSaves();
    if (failedSavesRef.current.size === 0) {
      setSaveProblem(null);
      retryRef.current.delay = 2000;
    }
    if (path === activeFileRef.current) setLastSaved(new Date().toISOString());
  };

  // The server refused the save as a conflict; the conflict dialog takes over.
  const saveRefused = (seq, path) => {
    settleSave(seq);
    failedSavesRef.current.delete(path);
    persistFailedSaves();
    if (failedSavesRef.current.size === 0) setSaveProblem(null);
  };

  // Send one save now: over the socket when it is open, else over HTTP.
  // Resolves once the outcome is known for HTTP saves (socket saves report
  // back through onmessage). `baseVersion` overrides the open file's version
  // (a retried edit keeps the version it was made on).
  const sendSave = (path, content, { http = false, baseVersion } = {}) => {
    if (!isFilePath(path)) return Promise.resolve(); // no file open: nothing to save
    // Refused as too large before: try again only once the text is shorter.
    const refusedLength = tooLargeRef.current.get(path);
    if (refusedLength != null) {
      if (content.length >= refusedLength) return Promise.resolve();
      tooLargeRef.current.delete(path);
    }
    const seq = ++saveSeqRef.current;
    const base = baseVersion !== undefined ? (baseVersion ?? undefined) : currentBaseVersion(path);
    lastSentRef.current = { path, content };
    const timer = setTimeout(() => {
      if (inFlightRef.current.has(seq)) saveFailed(seq, path, content, 'TexOwl did not confirm the save.');
    }, 10000);
    inFlightRef.current.set(seq, { path, content, baseVersion: base, timer });
    const ws = wsRef.current;
    if (!http && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'save',
        projectId: id,
        path,
        seq,
        generation: historyGenerationRef.current,
        ...saveBody(path, content, { baseVersion: base }),
      }));
      return Promise.resolve();
    }
    return putFile(path, content, { baseVersion: base }).then(
      () => saveLanded(seq, path),
      (err) => {
        const status = err.response?.status;
        if (status === 409 && err.response.data?.conflict) saveRefused(seq, path);
        else if (status === 413) saveTooLarge(seq, path, err.response?.data?.message);
        else {
          saveFailed(seq, path, content, err.response?.data?.message || 'TexOwl could not reach its local server.');
          if (status === 404) checkProjectStillExists();
        }
      },
    );
  };

  // The server never accepts this text (over the size limit): retrying cannot
  // help, so say so once instead of showing "Not saved" forever.
  const tooLargeRef = useRef(new Map()); // path -> length of the refused text
  const saveTooLarge = (seq, path, message) => {
    const entry = inFlightRef.current.get(seq);
    const alreadyTold = tooLargeRef.current.has(path);
    tooLargeRef.current.set(path, entry?.content?.length ?? 0);
    saveRefused(seq, path);
    if (alreadyTold) return;
    dialog.alert({
      title: `${path.split('/').pop()} is too large to save`,
      message: `${message || 'This file is larger than TexOwl can save.'} Changes to this file are not saved. `
        + 'Make it smaller (for example, split it into files joined with \\input), or edit it in another program.',
      tone: 'danger',
    });
  };

  function retryFailedSaves() {
    if (conflictOpenRef.current) { scheduleRetry(); return; }
    for (const [path, { content, baseVersion }] of failedSavesRef.current) {
      sendSave(path, content, { http: true, baseVersion: baseVersion ?? null });
    }
  }

  // Write a waiting edit right away (switching or closing a file, leaving).
  const flushPendingSave = () => {
    const pending = pendingSaveRef.current;
    if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
    if (!pending || conflictOpenRef.current) return;
    pendingSaveRef.current = null;
    sendSave(pending.path, pending.content);
  };

  // Before a file is renamed, moved or deleted (or the app updates): write the
  // waiting edit under its current name and wait, briefly, for saves in flight.
  const flushBeforeFileChange = async () => {
    const pending = pendingSaveRef.current;
    if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
    if (pending && !conflictOpenRef.current) {
      pendingSaveRef.current = null;
      await sendSave(pending.path, pending.content, { http: true });
    }
    const until = Date.now() + 4000;
    while (inFlightRef.current.size > 0 && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  // Drop a waiting edit (the project was restored or reloaded from disk).
  const discardPendingSave = () => {
    if (saveTimeoutRef.current) { clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
    pendingSaveRef.current = null;
  };

  // Paths of edits not yet on disk follow a rename or move, so they are never
  // written back under the old name (which would recreate the old file).
  const remapSavePaths = (mapPath) => {
    if (pendingSaveRef.current) pendingSaveRef.current = { ...pendingSaveRef.current, path: mapPath(pendingSaveRef.current.path) };
    if (fileVersionRef.current.path) fileVersionRef.current = { ...fileVersionRef.current, path: mapPath(fileVersionRef.current.path) };
    const failed = [...failedSavesRef.current.entries()];
    failedSavesRef.current = new Map(failed.map(([path, entry]) => [mapPath(path), entry]));
    for (const entry of inFlightRef.current.values()) entry.path = mapPath(entry.path);
    persistFailedSaves();
  };

  // Edits of a deleted file have nowhere to go.
  const dropSavesFor = (gone) => {
    if (pendingSaveRef.current && gone(pendingSaveRef.current.path)) discardPendingSave();
    for (const path of [...failedSavesRef.current.keys()]) if (gone(path)) failedSavesRef.current.delete(path);
    persistFailedSaves();
    if (failedSavesRef.current.size === 0) setSaveProblem(null);
  };

  // Edits kept in the browser by an earlier window of this project (reload,
  // crash, backend down while closing): send them again once the project is
  // known to exist. A copy that did reach the disk is written once more,
  // unchanged. This window then keeps them (another window may also send
  // them; the same text twice is harmless).
  function restoreKeptEdits() {
    const kept = readUnsaved(id);
    const paths = Object.keys(kept);
    if (paths.length === 0) return;
    for (const path of paths) {
      if (failedSavesRef.current.has(path)) continue;
      failedSavesRef.current.set(path, { content: kept[path].content, seq: 0, baseVersion: kept[path].baseVersion ?? null });
      ownedUnsavedRef.current.add(path);
    }
    retryFailedSaves();
  }

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let disposed = false;
    let retryTimer = null;

    const connect = () => {
      if (disposed) return;
      const ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'saved') {
          noteSaved(data.path, data.version);
          saveLanded(data.seq, data.path);
        }
        if (data.type === 'error' && inFlightRef.current.has(data.seq)) {
          const entry = inFlightRef.current.get(data.seq);
          saveFailed(data.seq, entry.path, entry.content, data.message);
        }
        if (data.type === 'conflict') {
          saveRefused(data.seq, data.path);
          conflictHandlerRef.current?.(data);
        }
        if (data.type === 'saved' && data.path === activeFileRef.current) {
          if (data.generation != null) historyGenerationRef.current = data.generation;
          autoCompileRef.current?.();
        }
        if (data.type === 'stale') {
          // Deliberately rejected: the edit belonged to a restored-away version.
          saveRefused(data.seq, data.path);
          historyGenerationRef.current = data.generation;
          discardPendingSave();
          setProjectContentVersion((version) => version + 1);
          dialog.alert({
            title: 'Project restored in another history action',
            message: 'A pending edit belonged to the previous project version, so TexOwl safely rejected it and reloaded the restored source.',
          });
        }
      };
      // Back after a backend restart: write what could not be saved meanwhile.
      ws.onopen = () => {
        if (failedSavesRef.current.size > 0) retryFailedSaves();
      };
      // Reconnect after a backend restart; otherwise autosave dies silently
      ws.onclose = () => {
        if (!disposed) retryTimer = setTimeout(connect, 2000);
      };
      wsRef.current = ws;
    };
    connect();

    const handleWordCountReq = () => {
      const count = contentRef.current.trim().split(/\s+/).filter(Boolean).length;
      dialog.alert({
        title: 'Document word count',
        message: `${count.toLocaleString()} words in the active file.`,
      });
    };
    window.addEventListener('texowl:request-word-count', handleWordCountReq);

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      wsRef.current?.close(); // legal in any readyState, incl. CONNECTING
      window.removeEventListener('texowl:request-word-count', handleWordCountReq);
    };
  }, [dialog, id]);

  // Keep latest content readable from stable event handlers
  const contentRef = useRef(content);
  useEffect(() => { contentRef.current = content; }, [content]);

  // Auto-compile (Overleaf's "autocompile"): after each autosave lands,
  // trigger a compile unless one is already running.
  // It waits for a 2-second pause in saves, and a save during a compile
  // queues one more compile for when it ends, so fast typing does not start a
  // compile per keystroke burst (or run into the compile rate limit).
  const autoCompileRef = useRef(null);
  const autoCompileTimerRef = useRef(null);
  const autoCompileAgainRef = useRef(false);
  useEffect(() => {
    autoCompileRef.current = autoCompile
      ? () => {
        clearTimeout(autoCompileTimerRef.current);
        autoCompileTimerRef.current = setTimeout(() => {
          if (compilingRef.current) autoCompileAgainRef.current = true;
          else handleCompile();
        }, 2000);
      }
      : null;
  });
  useEffect(() => () => clearTimeout(autoCompileTimerRef.current), []);

  useEffect(() => {
    if (!project || !activeFile) return;
    // Write the edit still waiting for autosave now: it belongs to the file
    // being left (the save carries its own path, so it cannot land on the
    // incoming file).
    flushPendingSave();
    const fileType = getFileType(activeFile);
    setLoading(true);
    setLastSaved(null);
    setFileSrc(null); // Reset binary src

    contentPathRef.current = null;
    if (fileType === 'text') {
      const requested = activeFile;
      // A response for a file the user has already left is dropped: its text
      // must not appear (and then be saved) under the file now open.
      const stillWanted = () => activeFileRef.current === requested;
      api.get(projectFileUrl(id, requested))
        .then(res => {
          if (!stillWanted()) return;
          contentPathRef.current = requested;
          // An edit of this file that is not on disk yet (failed, or still on
          // its way) is what the user last saw: show it, based on the version
          // it was made on, so further typing builds on it and a change made
          // elsewhere meanwhile still raises the conflict question.
          const unsaved = unsavedTextFor(requested);
          if (unsaved && unsaved.content !== res.data.data) {
            fileVersionRef.current = { path: requested, version: unsaved.baseVersion ?? res.data.version ?? null };
            setContent(unsaved.content);
          } else {
            fileVersionRef.current = { path: requested, version: res.data.version ?? null };
            setContent(res.data.data);
          }
          setLoadKey((key) => key + 1);
        })
        .catch(err => {
          if (!stillWanted()) return;
          console.error(`Failed to load ${requested}`, err);
          setContent('% Error: Could not load file from server.');
          setLoadKey((key) => key + 1);
        })
        .finally(() => { if (stillWanted()) setLoading(false); });
    } else {
      // For image/pdf: build a direct URL to serve from backend
      setFileSrc(`${api.defaults.baseURL}${projectFileUrl(id, activeFile)}`);
      setLoading(false);
    }
  }, [id, activeFile, projectContentVersion, project]);

  // An edit still waiting for autosave is written when the editor closes or
  // switches project, so leaving within the autosave delay loses nothing.
  useEffect(() => () => {
    const pending = pendingSaveRef.current;
    discardPendingSave();
    clearTimeout(retryRef.current.timer);
    retryRef.current.timer = null;
    const unsaved = new Map([...failedSavesRef.current].map(([path, entry]) => [path, entry]));
    // Saves still unanswered: their replies will never reach this project's
    // view again, so they are written once more like the failed ones.
    const inFlight = [...inFlightRef.current.entries()].sort(([a], [b]) => a - b);
    for (const [seq, entry] of inFlight) {
      clearTimeout(entry.timer);
      if (!(unsaved.get(entry.path)?.seq > seq)) unsaved.set(entry.path, { ...entry, seq });
    }
    inFlightRef.current = new Map();
    failedSavesRef.current = new Map();
    if (pending) unsaved.set(pending.path, { content: pending.content, baseVersion: currentBaseVersion(pending.path) });
    // Kept in the browser until the disk has them (see readUnsaved above).
    keepUnsaved(id, unsaved, ownedUnsavedRef.current);
    ownedUnsavedRef.current = new Set(); // the next project starts with none
    setSaveProblem(null); // a problem of this project is not the next one's
    for (const [path, entry] of unsaved) {
      api.put(projectFileUrl(id, path), saveBody(path, entry.content, { baseVersion: entry.baseVersion ?? undefined }))
        .then(() => forgetUnsaved(id, path, entry.content), () => {});
    }
  }, [id]);

  // The desktop shell calls this before it stops the backend to install an
  // update (src-tauri/src/main.rs), then waits briefly.
  useEffect(() => {
    window.texowlBeforeUpdate = () => { flushBeforeFileChange(); };
    return () => { delete window.texowlBeforeUpdate; };
  });

  // Reloading or closing the window: a normal request may be cut off, so
  // send the waiting edit with keepalive (or over the socket when large).
  useEffect(() => {
    const onLeave = (event) => {
      // Edits that could not be written: ask before the page goes (a reload
      // still keeps them in the browser and sends them again).
      if (event?.type === 'beforeunload' && failedSavesRef.current.size > 0) {
        event.preventDefault();
        event.returnValue = '';
      }
      if (conflictOpenRef.current) return;
      const pending = pendingSaveRef.current;
      discardPendingSave();
      const unsaved = new Map([...failedSavesRef.current].map(([path, entry]) => [path, entry]));
      if (pending) unsaved.set(pending.path, { content: pending.content, baseVersion: currentBaseVersion(pending.path) });
      keepUnsaved(id, unsaved, ownedUnsavedRef.current);
      for (const [path, entry] of unsaved) {
        const text = entry.content;
        const body = JSON.stringify(saveBody(path, text, { baseVersion: entry.baseVersion ?? undefined }));
        if (body.length < 60000) {
          fetch(`${api.defaults.baseURL}${projectFileUrl(id, path)}`, {
            method: 'PUT',
            keepalive: true,
            headers: { 'Content-Type': 'application/json', 'X-TexOwl': '1' },
            body,
          }).catch(() => {});
        } else {
          sendSave(path, text);
        }
      }
    };
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [id]);

  // The server refused a save because the file changed in another window or
  // program (or was deleted). Ask which version to keep; Escape keeps mine.
  conflictHandlerRef.current = async ({ path, content, reason }) => {
    if (conflictOpenRef.current) return;
    conflictOpenRef.current = true;
    const pending = pendingSaveRef.current;
    discardPendingSave();
    const isOpen = path === activeFileRef.current && contentPathRef.current === path;
    const sent = lastSentRef.current?.path === path ? lastSentRef.current.content : null;
    const mine = isOpen ? contentRef.current : (pending?.path === path ? pending.content : (content ?? sent));
    let loadOther = false;
    try {
      loadOther = await dialog.confirm({
        title: reason === 'deleted' ? `${path} was deleted` : `${path} changed elsewhere`,
        message: reason === 'deleted'
          ? 'This file was deleted or renamed outside this window, so your latest edit was not saved. Keep your version to save it again, or close the file.'
          : 'Another window or program changed this file since you opened it, so your latest edit was not saved. Keep your version to save it over theirs (theirs stays in History), or load theirs and drop your unsaved changes.',
        confirmLabel: reason === 'deleted' ? 'Close the file' : 'Load their version',
        cancelLabel: 'Keep my version',
        tone: 'danger',
      });
    } finally {
      conflictOpenRef.current = false;
    }
    if (loadOther) {
      if (reason === 'deleted') {
        handleFileDeleted(path, false);
        setProjectContentVersion((version) => version + 1); // refresh the tree
      } else if (path === activeFileRef.current) {
        setProjectContentVersion((version) => version + 1); // reload the file
      }
      return;
    }
    if (mine == null) return;
    try {
      await putFile(path, mine, { force: true });
      if (reason === 'deleted') setProjectContentVersion((version) => version + 1);
    } catch (err) {
      if (err.response?.status !== 409) {
        dialog.alert({ title: 'Document not saved', message: err.response?.data?.message || 'TexOwl could not save the file.', tone: 'danger' });
      }
    }
  };

  const handleContentChange = (newContent) => {
    setContent(newContent);

    // Capture the target path NOW; by the time the debounce fires the user
    // may have switched files, and this content must never follow them.
    const targetPath = activeFileRef.current;
    // Text that does not belong to the open file (still loading, or the
    // load-error placeholder) is never saved.
    if (!targetPath || contentPathRef.current !== targetPath) return;

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    pendingSaveRef.current = { path: targetPath, content: newContent };
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      flushPendingSave();
    }, 1500);
  };

  const compileSeq = useRef(0);
  const handleCompile = async (opts = {}) => {
    if (compilingRef.current) return; // one in-flight compile per view
    const seq = ++compileSeq.current;
    setCompilingSafe(true);

    // Save the buffer first, but only if a TEXT file is active (with an
    // image/PDF open, `content` still holds the previous text file).
    // Right after switching files `content` can still hold the previous
    // file, so save only when it belongs to the active one.
    const isTextActive = Boolean(activeFile) && getFileType(activeFile) === 'text';
    if (isTextActive && contentPathRef.current === activeFile && !conflictOpenRef.current) {
      discardPendingSave(); // this save carries the same text
      await sendSave(activeFile, content, { http: true }); // a failure is kept and retried
    }

    try {
      // Overleaf semantics: always compile the project's MAIN document
      const res = await api.post('/compile', {
        projectId: id,
        file: project?.main_file || undefined,
        clean: opts.clean || undefined,
        draft: opts.draft || undefined,
        scope: opts.scope || undefined,
      });
      const {
        file, success, superseded, cancelled, timedOut, hasPdf, parsedLog, log, draft,
        scope, scopeWarnings, missingFiles: missing,
      } = res.data.data;

      if (superseded) return; // a newer compile is already running
      if (cancelled) {
        // Stopped with the Stop button: the last good PDF stays on screen.
        setLogs([{ type: 'warning', message: 'Compile stopped. The PDF shows the last finished compile.' }]);
        return;
      }
      setMissingFiles(success ? [] : (missing || []));
      setCompileCount((n) => n + 1);
      // A project without a main document gets one chosen by the compile.
      if (file && !opts.scope) setProject((p) => (p && !p.main_file ? { ...p, main_file: file } : p));

      if (hasPdf) {
        setCompiledFile(file);
        setCompiledDraft(Boolean(draft));
        setCompiledScope(scope || null);
        setPdfVersion(v => v + 1); // triggers binary refetch
      }

      const partialWarnings = (scopeWarnings || []).map((message) => ({ type: 'warning', message }));
      if (!success && (!parsedLog || parsedLog.length === 0)) {
        setLogs([...partialWarnings, {
          type: 'error',
          message: timedOut
            ? 'Compilation timed out and was stopped.'
            : (log || 'Failed to compile. Run "npm run doctor" in backend/ to check your LaTeX setup.'),
        }]);
      } else {
        setLogs([...partialWarnings, ...(parsedLog || [])]);
      }
    } catch (err) {
      console.error(err);
      const msg = err.response?.data?.message
        || (typeof err.response?.data?.error === 'string' ? err.response.data.error : null)
        || (err.response ? `Compilation request failed (HTTP ${err.response.status}).` : 'Compilation request failed. Is the backend running?');
      setLogs([{ type: 'error', message: msg }]);
    } finally {
      if (seq === compileSeq.current) setCompilingSafe(false);
      if (autoCompileAgainRef.current) {
        autoCompileAgainRef.current = false;
        autoCompileRef.current?.();
      }
    }
  };

  // The Stop button: ends the running compile (an endless loop would
  // otherwise run until the two-minute timeout).
  const handleStopCompile = async () => {
    try {
      await api.post(`/compile/${id}/stop`);
    } catch (err) {
      console.error('Stop compile failed', err);
    }
  };

  const headerCompileRef = useRef(handleCompile);
  headerCompileRef.current = handleCompile;
  const saveShortcutRef = useRef(null); // set below, next to handleSave
  useEffect(() => {
    const toggleSidebar = () => setIsSidebarOpen((current) => !current);
    const searchEditor = () => editorApiRef.current?.runCommand('search');
    const openProjectSettings = () => setShowProjectSettings(true);
    const compileFromMenu = (event) => headerCompileRef.current?.(event.detail || {});
    const compileShortcut = (event) => {
      // In a dialog (rename, new file...) Ctrl+Enter belongs to the dialog.
      if (event.target?.closest?.('[role=dialog]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        headerCompileRef.current?.();
      }
      // Ctrl+S: save the open file now (Help > Keyboard shortcuts).
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveShortcutRef.current?.();
      }
    };
    window.addEventListener('texowl:toggle-sidebar', toggleSidebar);
    window.addEventListener('texowl:search-editor', searchEditor);
    window.addEventListener('texowl:project-settings', openProjectSettings);
    window.addEventListener('texowl:compile', compileFromMenu);
    // Files changed on disk by TexOwl itself (cloud sync import): reload them
    const filesChanged = () => {
      discardPendingSave();
      setProjectContentVersion((version) => version + 1);
    };
    window.addEventListener('texowl:project-files-changed', filesChanged);
    window.addEventListener('keydown', compileShortcut);
    return () => {
      window.removeEventListener('texowl:toggle-sidebar', toggleSidebar);
      window.removeEventListener('texowl:search-editor', searchEditor);
      window.removeEventListener('texowl:project-settings', openProjectSettings);
      window.removeEventListener('texowl:compile', compileFromMenu);
      window.removeEventListener('texowl:project-files-changed', filesChanged);
      window.removeEventListener('keydown', compileShortcut);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('texowl-workspace-layout', workspaceMode);
  }, [workspaceMode]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('texowl:focus-mode-change', { detail: { active: focusMode } }));
  }, [focusMode]);

  useEffect(() => () => {
    window.dispatchEvent(new CustomEvent('texowl:focus-mode-change', { detail: { active: false } }));
  }, []);

  useEffect(() => {
    const toggleFocusShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'm') {
        event.preventDefault();
        setFocusMode((current) => !current);
      }
    };
    window.addEventListener('keydown', toggleFocusShortcut);
    return () => window.removeEventListener('keydown', toggleFocusShortcut);
  }, []);

  const handleSave = async () => {
    if (!activeFile || getFileType(activeFile) !== 'text') return; // no file open: nothing to save
    if (contentPathRef.current !== activeFile) return; // still loading: nothing of this file to save
    if (conflictOpenRef.current) return;
    discardPendingSave();
    try {
      await putFile(activeFile, content);
      saveLanded(++saveSeqRef.current, activeFile);
      await Promise.all([refreshCompileScopes(), refreshCompletionIndex()]);
    } catch (err) {
      if (err.response?.status === 409) return; // asked about in the conflict dialog
      const message = err.response?.data?.message || 'TexOwl could not save the active document.';
      // Retried until it lands.
      rememberFailedSave(++saveSeqRef.current, activeFile, content, message, currentBaseVersion(activeFile));
      await dialog.alert({
        title: 'Document not saved',
        message: err.response?.data?.message || 'TexOwl could not save the active document.',
        tone: 'danger',
      });
    }
  };
  saveShortcutRef.current = handleSave;

  // --- SyncTeX inverse search: double-click in PDF -> source line ---
  const handleSyncEdit = async ({ page, x, y }) => {
    try {
      const res = await api.get(`/projects/${id}/synctex/edit`, { params: { page, x, y } });
      const { file, line } = res.data.data;
      if (!file) return; // location resolved to a class/package file
      if (file === activeFileRef.current) {
        editorApiRef.current?.scrollToLine(line);
      } else {
        pendingJumpLine.current = line;
        openFile(file); // gives the file its own tab, not just the editor content
      }
    } catch (err) {
      // 404 = not compiled yet / no mapping at that spot - silently ignore
      if (err.response?.status !== 404) console.error('SyncTeX edit failed', err);
    }
  };

  // Compile log entry clicked: open its file and go to the line
  const handleLogJump = ({ file, line }) => {
    if (!file || line == null) return;
    if (file === activeFileRef.current && contentPathRef.current === file) {
      editorApiRef.current?.scrollToLine(line);
    } else {
      pendingJumpLine.current = line;
      openFile(file);
    }
  };

  // Apply a pending jump once the newly opened file's content is in
  const pendingJumpLine = useRef(null);
  useEffect(() => {
    if (pendingJumpLine.current != null && !loading) {
      const line = pendingJumpLine.current;
      pendingJumpLine.current = null;
      // next tick: let CodeMirror receive the new doc first
      setTimeout(() => editorApiRef.current?.scrollToLine(line), 50);
    }
  }, [loading, content]);

  // --- SyncTeX forward search: cursor line -> PDF position (Ctrl+Alt+J) ---
  const handleSyncView = async () => {
    const line = editorApiRef.current?.getCursorLine?.();
    if (!line) return;
    try {
      const res = await api.get(`/projects/${id}/synctex/view`, {
        params: { file: activeFileRef.current, line },
      });
      pdfViewerRef.current?.jumpTo(res.data.data);
    } catch (err) {
      if (err.response?.status !== 404) console.error('SyncTeX view failed', err);
    }
  };
  const handleSyncViewRef = useRef(handleSyncView);
  handleSyncViewRef.current = handleSyncView;

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.altKey && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault();
        handleSyncViewRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pdfUrl = `${api.defaults.baseURL}/projects/${id}/pdf?v=${pdfVersion}`
    + (compiledFile ? `&file=${encodeURIComponent(compiledFile)}` : '')
    + (compiledDraft ? '&draft=1' : '')
    + (compiledScope ? `&scope=${encodeURIComponent(compiledScope.id)}` : '');

  const currentCompileScope = compileScopeInfo.scopes?.find(
    (scope) => scope.files?.includes(activeFile),
  ) || null;

  const handleHistoryRestored = useCallback(async (result) => {
    discardPendingSave();
    historyGenerationRef.current = result.generation ?? historyGenerationRef.current;

    const restoredFiles = result.files || [];
    const preferred = restoredFiles.includes(activeFileRef.current)
      ? activeFileRef.current
      : restoredFiles.includes(project?.main_file)
        ? project.main_file
        : restoredFiles.find((file) => file.toLowerCase() === 'main.tex')
          || restoredFiles.find((file) => file.toLowerCase().endsWith('.tex'))
          || activeFileRef.current;
    setOpenTabs((tabs) => {
      const remaining = tabs.filter((file) => restoredFiles.includes(file));
      return remaining.includes(preferred) ? remaining : [preferred, ...remaining];
    });
    setActiveFile(preferred);
    setProjectContentVersion((version) => version + 1);
    await Promise.all([refreshCompletionIndex(), refreshCompileScopes()]);
  }, [project?.main_file, refreshCompletionIndex, refreshCompileScopes]);

  if (projectLoadError && !project) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-surface p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-lg font-semibold text-ink">Project not available</h1>
          <p className="text-sm text-muted">{projectLoadError}</p>
          <Link to="/app/dashboard" className="inline-block px-5 py-2 text-sm font-bold bg-accent text-accent-ink rounded-lg hover:bg-accent-hi transition-colors">
            Back to projects
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 flex flex-row bg-surface overflow-hidden">

      {/* 1. Overleaf Collapsible Icon Controller Sidebar */}
      {!focusMode && <div className="w-14 bg-rail flex flex-col items-center flex-shrink-0 z-20 border-r border-line">
         <button
           onClick={() => setIsSidebarOpen(!isSidebarOpen)}
           className="w-full py-4 mt-2 flex justify-center text-ink hover:bg-chrome transition" title="Menu">
            <Menu size={20} />
         </button>

         <div className="w-8 border-b border-line my-2"></div>

         <button onClick={() => { setSidebarMode('source'); setIsSidebarOpen(true); }} className={`w-full py-4 flex justify-center transition border-l-2 ${isSidebarOpen && sidebarMode === 'source' ? 'text-accent bg-chrome border-accent' : 'text-muted border-transparent hover:text-ink hover:bg-chrome'}`} title="Source">
            <FileCode size={20} />
         </button>
         <button onClick={() => editorApiRef.current?.runCommand('search')} className="w-full py-4 flex justify-center text-muted border-l-2 border-transparent hover:text-ink hover:bg-chrome transition" title="Search">
            <Search size={20} />
         </button>
         <button onClick={() => { setSidebarMode('history'); setIsSidebarOpen(true); }} className={`w-full py-4 flex justify-center transition border-l-2 ${isSidebarOpen && sidebarMode === 'history' ? 'text-accent bg-chrome border-accent' : 'text-muted border-transparent hover:text-ink hover:bg-chrome'}`} title="History">
            <History size={20} />
         </button>

         <div className="mt-auto"></div>

         <button
           onClick={() => setShowProjectSettings(true)}
           className="w-full py-4 mb-2 flex justify-center text-muted hover:text-ink hover:bg-chrome transition" title="Project settings">
            <Settings size={20} />
         </button>
      </div>}

      {/* 2. File tree sidebar: hidden, not unmounted, when collapsed
          (its window-event listeners serve the Header's File menu) */}
      {!focusMode && (
         <div className={`h-full border-r border-line z-10 transition-all ${isSidebarOpen ? '' : 'hidden'}`}>
            <div className={sidebarMode === 'source' ? 'h-full' : 'hidden'}>
              <Sidebar
                 key={`source-${projectContentVersion}`}
                 projectId={id}
                 activeFile={activeFile}
                 onSelectFile={openFile}
                 content={content}
                 onJumpToChar={(charPos) => editorApiRef.current?.scrollToChar(charPos)}
                 mainFile={project?.main_file}
                 onSetMainFile={handleSetMainFile}
                 onFileRenamed={handleFileRenamed}
                 onFileDeleted={handleFileDeleted}
                 onBeforeFileChange={flushBeforeFileChange}
                 onProjectFilesChanged={refreshCompletionIndex}
               />
            </div>
            {sidebarMode === 'history' && (
              <HistoryPanel projectId={id} onRestored={handleHistoryRestored} />
            )}
         </div>
      )}

      {/* 3. Core Working Environment */}
      <div className="flex flex-col flex-1 h-full min-w-0 bg-surface relative">
        <EditorToolbar
          onCompile={() => handleCompile()}
          onStopCompile={handleStopCompile}
          onCompileDraft={() => handleCompile({ draft: true })}
          onCompileScope={(scope, options = {}) => handleCompile({ scope: scope.id, ...options })}
          onCompileClean={() => handleCompile({ clean: true })}
          onSave={handleSave}
          onJumpToPdf={compiledScope || compiledDraft ? null : handleSyncView}
          onEditorCommand={(command) => editorApiRef.current?.runCommand(command)}
          lastSaved={lastSaved}
          saveProblem={saveProblem}
          compiling={compiling}
          previewIsDraft={compiledDraft}
          previewScope={compiledScope}
          currentCompileScope={currentCompileScope}
          compileScopeCount={compileScopeInfo.scopes?.length || 0}
          compileScopeReason={compileScopeInfo.reason}
          workspaceMode={workspaceMode}
          onWorkspaceModeChange={setWorkspaceMode}
          focusMode={focusMode}
          onFocusModeChange={setFocusMode}
          onOpenPdf={() => window.open(pdfUrl, '_blank', 'noopener,noreferrer')}
        />

        {/* Open-file tabs (Overleaf-style) */}
        {workspaceMode !== 'pdf' && openTabs.length > 0 && (
          <div ref={tabStripRef} className="flex items-stretch bg-panel border-b border-line overflow-x-auto flex-shrink-0 h-8">
            {openTabs.map((tab) => (
              <div
                key={tab}
                data-active-tab={tab === activeFile ? 'true' : undefined}
                onClick={() => setActiveFile(tab)}
                title={tab}
                className={`group flex items-center gap-1.5 px-3 text-xs font-medium cursor-pointer border-r border-line whitespace-nowrap transition-colors ${
                  tab === activeFile
                    ? 'bg-surface text-ink border-t-2 border-t-accent'
                    : 'text-muted hover:text-ink hover:bg-sel border-t-2 border-t-transparent'
                }`}
              >
                <span className="max-w-[220px] truncate">{tabLabel(tab, openTabs)}</span>
                {openTabs.length > 1 && (
                  <button
                    onClick={(e) => closeTab(tab, e)}
                    title="Close tab"
                    className="p-0.5 rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-line/60 hover:text-ink transition-opacity"
                  ><X size={11} /></button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="relative flex-1 min-h-0 w-full overflow-hidden">
          {loading && (
             <div className="absolute inset-0 flex items-center justify-center text-muted bg-surface/70 z-20 backdrop-blur-sm">
               <span className="font-medium animate-pulse">Loading active file data...</span>
             </div>
          )}

          <SplitPane
            mode={workspaceMode}
            leftPanel={
               <div className="flex flex-col h-full bg-surface">
                 <div className="flex-1 overflow-auto min-h-0 bg-surface relative">
                   {(() => {
                     if (!activeFile) {
                       return (
                         <div className="flex items-center justify-center h-full bg-well p-6 text-sm text-muted">
                           No file is open. Choose a file in the project tree.
                         </div>
                       );
                     }
                     const fileType = getFileType(activeFile);
                     if (fileType === 'image') {
                       return (
                         <div className="flex items-center justify-center h-full bg-well p-6">
                           {fileSrc ? (
                             <div className="flex flex-col items-center gap-4 max-w-full">
                               <div className="text-muted text-xs uppercase tracking-widest font-bold mb-2">{activeFile}</div>
                               <img
                                 src={fileSrc}
                                 alt={activeFile}
                                 className="max-w-full max-h-[65vh] object-contain rounded shadow-2xl border border-line"
                               />
                             </div>
                           ) : (
                             <div className="text-muted animate-pulse">Loading image...</div>
                           )}
                         </div>
                       );
                     }
                     if (fileType === 'font') {
                       return (
                         <div className="flex items-center justify-center h-full bg-well p-6">
                           <div className="max-w-sm text-center space-y-3">
                             <div className="text-muted text-xs uppercase tracking-widest font-bold">{activeFile}</div>
                             <p className="text-ink font-semibold">Font file</p>
                             <p className="text-sm text-muted">
                               XeLaTeX and LuaLaTeX can load this font from the project with fontspec, for example {'\\setmainfont{'}{activeFile.split('/').pop()}{'}'}.
                             </p>
                             <a
                               href={`${api.defaults.baseURL}${projectFileUrl(id, activeFile)}?download=1`}
                               className="inline-block text-sm font-semibold text-accent hover:underline"
                             >
                               Download {activeFile.split('/').pop()}
                             </a>
                           </div>
                         </div>
                       );
                     }
                     if (fileType === 'eps') {
                       return (
                         <div className="flex items-center justify-center h-full bg-well p-6">
                           <div className="max-w-sm text-center space-y-3">
                             <div className="text-muted text-xs uppercase tracking-widest font-bold">{activeFile}</div>
                             <p className="text-ink font-semibold">EPS figure</p>
                             <p className="text-sm text-muted">
                               Browsers cannot show PostScript, so there is no preview here. LaTeX converts it to PDF when you compile, and it appears in the document as usual.
                             </p>
                             <a
                               href={`${api.defaults.baseURL}${projectFileUrl(id, activeFile)}?download=1`}
                               className="inline-block text-sm font-semibold text-accent hover:underline"
                             >
                               Download {activeFile.split('/').pop()}
                             </a>
                           </div>
                         </div>
                       );
                     }
                     if (fileType === 'pdf') {
                       return (
                         <div className="h-full w-full bg-well flex flex-col">
                           <div className="text-muted text-xs uppercase tracking-widest font-bold px-4 py-2 border-b border-line">{activeFile}</div>
                           {fileSrc ? (
                             <iframe
                               src={fileSrc}
                               title={activeFile}
                               className="flex-1 w-full border-0"
                             />
                           ) : (
                             <div className="flex-1 flex items-center justify-center text-muted animate-pulse">Loading PDF...</div>
                           )}
                         </div>
                       );
                     }
                     // Default: text editor
                     return (
                       <LatexEditor
                         value={content}
                         loadKey={loadKey}
                         onChange={handleContentChange}
                         onJumpToPdf={handleSyncView}
                         completionIndex={completionIndex}
                         activeFile={activeFile}
                         ref={editorApiRef}
                       />
                     );
                   })()}
                 </div>
               </div>
            }
            rightPanel={
              <div className="relative h-full w-full flex flex-col bg-well isolate">
                <div className="flex-1 overflow-hidden relative">
                  <div className="absolute inset-0">
                    <PdfViewer
                      ref={pdfViewerRef}
                      pdfUrl={pdfUrl}
                      compiling={compiling}
                      onSyncEdit={compiledScope || compiledDraft ? undefined : handleSyncEdit}
                      onDownload={() => window.open(`${pdfUrl}&download=1`, '_blank')}
                    />
                  </div>
                </div>
                {missingFiles.length > 0 && (
                  <MissingPackagesCard
                    key={compileCount}
                    missingFiles={missingFiles}
                    onRecompile={() => headerCompileRef.current?.()}
                  />
                )}
                <CompilationLog logs={logs} onJump={handleLogJump} />
              </div>
            }
          />
        </div>
      </div>

      {showProjectSettings && (
        <ProjectSettingsModal
          projectId={id}
          project={project}
          onClose={() => setShowProjectSettings(false)}
          onSaved={(proj) => setProject(proj)}
        />
      )}
    </div>
  );
}
