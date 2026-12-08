import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import api from '../../services/api.js';
import { projectFileUrl } from '../../services/files.js';
import ContextMenu from '../Common/ContextMenu.jsx';
import { useDialog } from '../Common/DialogProvider.jsx';
import {
  File, ChevronRight, ChevronDown, Plus, FolderPlus, Upload, List, Pencil, Trash2, Download,
  Home, MoreVertical, ShieldCheck, X,
} from 'lucide-react';
import FileIcon from '../Common/FileIcon.jsx';
import { parseOutline } from './outline.js';

const ALLOWED_EXTS = [
  '.tex', '.bib', '.txt', '.md', '.sty', '.cls', '.bst', '.bbl',
  '.def', '.cfg', '.bbx', '.cbx', '.lbx', '.dtx', '.ins', '.ltx',
  '.fd', '.clo', '.ldf', '.ist', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.eps',
  '.csv', '.dat', '.tsv', '.tikz', '.pgf', '.pdf_tex', '.lua', '.xmpdata', '.otf', '.ttf',
];
const UPLOAD_BATCH_SIZE = 20;
const GENERATED_BUILD_SUFFIXES = [
  '.synctex.gz', '.fdb_latexmk', '.aux', '.log', '.out', '.toc',
  '.lof', '.lot', '.fls', '.blg', '.nav', '.snm', '.vrb', '.dvi', '.xdv',
];

const isGeneratedBuildFile = (filePath) => {
  const fileName = filePath.split('/').pop().toLowerCase();
  return GENERATED_BUILD_SUFFIXES.some((suffix) => fileName.endsWith(suffix));
};

const formatUploadItems = (items, limit = 8) => {
  const visible = items.slice(0, limit).map((item) => `• ${item.name}: ${item.reason}`);
  if (items.length > limit) visible.push(`• …and ${items.length - limit} more`);
  return visible.join('\n');
};

const validateNewFilePath = (value) => {
  if (value.startsWith('/') || value.includes('\\') || value.split('/').includes('..')) {
    return 'Use a relative project path without backslashes or “..”.';
  }
  const fileName = value.split('/').pop() || '';
  const dotIndex = fileName.lastIndexOf('.');
  const extension = dotIndex > 0 ? fileName.slice(dotIndex).toLowerCase() : '';
  if (!ALLOWED_EXTS.includes(extension)) {
    return `Unsupported file type. Allowed: ${ALLOWED_EXTS.join(', ')}`;
  }
  return null;
};

const readDirectoryEntries = async (directoryEntry) => {
  const reader = directoryEntry.createReader();
  const entries = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return entries;
    entries.push(...batch);
  }
};

const walkDroppedEntry = async (entry, prefix = '') => {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [{ file, relativePath: `${prefix}${file.name}` }];
  }
  if (!entry.isDirectory) return [];
  const children = await readDirectoryEntries(entry);
  const nested = await Promise.all(children.map((child) => walkDroppedEntry(child, `${prefix}${entry.name}/`)));
  return nested.flat();
};

const collectDroppedItems = async (dataTransfer) => {
  const entries = Array.from(dataTransfer.items || [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.webkitGetAsEntry?.())
    .filter(Boolean);
  if (entries.length) return (await Promise.all(entries.map((entry) => walkDroppedEntry(entry)))).flat();
  return Array.from(dataTransfer.files || []).map((file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
  }));
};

function FileNode({ node, onSelect, activeFile, mainFile, onMove, onMenu, onDropFiles, depth = 0 }) {
  const [isOpen, setIsOpen] = useState(depth === 0);
  const [isDragOver, setIsDragOver] = useState(false);

  if (node.type === 'folder') {
    return (
      <div
        className={`select-none py-0.5 rounded transition-colors ${isDragOver ? 'bg-accent/15 ring-1 ring-accent' : ''}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragOver(true); }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(false);
          if (e.dataTransfer.files?.length) {
            onDropFiles(node.path, e.dataTransfer);        // OS files/folders into folder
            return;
          }
          const filePath = e.dataTransfer.getData('text/plain');
          if (filePath) onMove(filePath, node.path);       // internal move
        }}
        onContextMenu={(e) => onMenu(e, node)}
      >
        <div
          className="group flex items-center gap-1.5 px-2 py-1 hover:bg-sel cursor-pointer text-ink rounded-lg text-sm transition-colors"
          onClick={() => setIsOpen(!isOpen)}
        >
          {isOpen ? <ChevronDown size={14} className="opacity-60" /> : <ChevronRight size={14} className="opacity-60" />}
          <FileIcon folder open={isOpen} />
          <span className="truncate">{node.name}</span>
          {isDragOver && <span className="ml-auto text-[10px] font-bold text-accent">Drop here</span>}
          <button
            title="Actions"
            onClick={(e) => { e.stopPropagation(); onMenu(e, node); }}
            className="ml-auto p-0.5 rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-line/60 transition-opacity"
          ><MoreVertical size={13} /></button>
        </div>
        {isOpen && node.children && node.children.length > 0 && (
          <div className="pl-4 ml-[11px] border-l border-line mt-0.5">
            {node.children.map(child => (
              <FileNode key={child.path} node={child} onSelect={onSelect} activeFile={activeFile}
                mainFile={mainFile} onMove={onMove} onMenu={onMenu} onDropFiles={onDropFiles} depth={depth + 1} />
            ))}
          </div>
        )}
      </div>
    );
  }

  const isMain = node.path === mainFile;
  const isActive = activeFile === node.path;

  return (
    <div className="py-0.5"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', node.path);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onContextMenu={(e) => onMenu(e, node)}
    >
      {/* Selected file: solid accent while the tree has focus, softened
          while the keyboard is in the editor (see the tree's group/tree). */}
      <div
        className={`group flex items-center gap-2 px-2 py-1 cursor-pointer text-sm rounded-lg transition-colors ${isActive
          ? 'file-row-active font-medium bg-accent/25 text-ink group-focus-within/tree:bg-accent group-focus-within/tree:text-accent-ink'
          : 'hover:bg-sel text-muted hover:text-ink'}`}
        onClick={() => onSelect(node.path)}
      >
        <FileIcon name={node.name} isMain={isMain} />
        <span className="truncate">{node.name}</span>
        {isMain && (
          <span
            title="Main document"
            className={`flex-shrink-0 rounded-full px-1.5 text-[9.5px] font-semibold leading-4 tracking-wider ${isActive
              ? 'bg-accent-ink/20 text-ink group-focus-within/tree:text-accent-ink'
              : 'border border-line text-muted'}`}
          >MAIN</span>
        )}
        <button
          title="Actions"
          onClick={(e) => { e.stopPropagation(); onMenu(e, node); }}
          className={`ml-auto p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity ${isActive ? 'text-current hover:bg-accent-ink/15' : 'text-muted hover:bg-line/60'}`}
        ><MoreVertical size={13} /></button>
      </div>
    </div>
  );
}

export default function Sidebar({
  projectId, activeFile, onSelectFile, content = '', onJumpToChar,
  mainFile, onSetMainFile, onFileRenamed, onFileDeleted, onProjectFilesChanged, onBeforeFileChange,
}) {
  const dialog = useDialog();
  const [tree, setTree] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('files'); // 'files' | 'toc'
  const [menu, setMenu] = useState(null); // { x, y, node|null }
  const [treeDragOver, setTreeDragOver] = useState(false);
  const [uploadDialog, setUploadDialog] = useState(null); // { targetFolder }
  const [uploadDropActive, setUploadDropActive] = useState(false);
  const [browserDropActive, setBrowserDropActive] = useState(false);
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  // Parse LaTeX headings for Table of Contents
  const tocItems = useMemo(() => parseOutline(content), [content]);

  const tocIndent = { part: 0, chapter: 0, section: 0, subsection: 1, subsubsection: 2, paragraph: 3, subparagraph: 4 };
  const tocColor = { part: 'text-ink font-bold uppercase', chapter: 'text-ink font-bold', section: 'text-ink font-semibold', subsection: 'text-muted font-medium', subsubsection: 'text-muted', paragraph: 'text-muted italic', subparagraph: 'text-muted italic' };

  const fetchTree = useCallback(() => {
    api.get(`/projects/${projectId}/files`)
      .then((res) => {
        setTree(res.data.data);
        onProjectFilesChanged?.();
      })
      .catch(err => console.error(err))
      .finally(() => setLoading(false));
  }, [projectId, onProjectFilesChanged]);

  // ------- file operations -------

  const uploadFiles = useCallback(async (targetFolder, uploadItems) => {
    const items = Array.from(uploadItems).map((item) => item.file ? item : ({
      file: item,
      relativePath: item.webkitRelativePath || item.name,
    }));
    if (items.length === 0) return;

    const ignored = items.filter(({ relativePath }) => isGeneratedBuildFile(relativePath));
    const bad = items.filter(({ file, relativePath }) => {
      if (isGeneratedBuildFile(relativePath)) return false;
      const ext = ('.' + file.name.split('.').pop()).toLowerCase();
      return !ALLOWED_EXTS.includes(ext);
    });
    const good = items.filter(item => !ignored.includes(item) && !bad.includes(item));
    if (good.length === 0) {
      await dialog.alert({
        title: bad.length ? 'No supported files found' : 'Build files skipped',
        message: [
          ignored.length ? `${ignored.length} generated LaTeX build file${ignored.length === 1 ? '' : 's'} skipped.` : '',
          bad.length ? `${bad.length} unsupported file${bad.length === 1 ? '' : 's'} rejected:\n${bad.map(({ relativePath }) => relativePath).join('\n')}` : '',
        ].filter(Boolean).join('\n\n'),
        tone: bad.length ? 'danger' : undefined,
      });
      return;
    }

    try {
      setLoading(true);
      const saved = [];
      const serverIgnored = [];
      const serverRejected = [];
      const failedBatches = [];
      const batches = [];
      for (let start = 0; start < good.length; start += UPLOAD_BATCH_SIZE) {
        batches.push(good.slice(start, start + UPLOAD_BATCH_SIZE));
      }

      for (let index = 0; index < batches.length; index += 1) {
        const formData = new FormData();
        for (const { file, relativePath } of batches[index]) {
          formData.append('files', file, relativePath);
        }
        if (targetFolder) formData.append('path', targetFolder);

        try {
          const res = await api.post(`/projects/${projectId}/files/upload`, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
          });
          saved.push(...(res.data.saved || []));
          serverIgnored.push(...(res.data.ignored || []));
          serverRejected.push(...(res.data.rejected || []));
        } catch (error) {
          const data = error.response?.data;
          serverIgnored.push(...(data?.ignored || []));
          serverRejected.push(...(data?.rejected || []));
          failedBatches.push({
            name: `Batch ${index + 1} of ${batches.length}`,
            reason: data?.message || 'The server could not process this batch.',
          });
          if (!data?.rejected?.length && !data?.ignored?.length) break;
        }
      }

      const allIgnored = [...ignored, ...serverIgnored];
      const allRejected = [
        ...bad.map(({ relativePath }) => ({ name: relativePath, reason: 'unsupported file type' })),
        ...serverRejected,
        ...failedBatches,
      ];
      if (saved.length === 0) {
        await dialog.alert({
          title: 'No files were uploaded',
          message: [
            `${items.length} file${items.length === 1 ? ' was' : 's were'} selected, but none passed the upload checks.`,
            allIgnored.length ? `${allIgnored.length} generated build file${allIgnored.length === 1 ? '' : 's'} skipped.` : '',
            allRejected.length ? `Files requiring attention:\n${formatUploadItems(allRejected)}` : '',
          ].filter(Boolean).join('\n\n'),
          tone: 'danger',
        });
      } else if (allIgnored.length || allRejected.length || batches.length > 1) {
        await dialog.alert({
          title: allRejected.length ? 'Upload completed with warnings' : 'Upload complete',
          message: [
            `${saved.length} of ${items.length} selected file${items.length === 1 ? '' : 's'} uploaded${batches.length > 1 ? ` in ${batches.length} secure batches` : ''}.`,
            allIgnored.length ? `${allIgnored.length} generated LaTeX build file${allIgnored.length === 1 ? '' : 's'} skipped.` : '',
            allRejected.length ? `${allRejected.length} unsupported, duplicate, or unsafe file${allRejected.length === 1 ? '' : 's'} not uploaded:\n${formatUploadItems(allRejected)}` : '',
          ].filter(Boolean).join('\n\n'),
          tone: allRejected.length ? 'warning' : undefined,
        });
      }
      fetchTree();
    } catch (err) {
      console.error(err);
      await dialog.alert({
        title: 'Upload could not start',
        message: err.response?.data?.message || 'TexOwl could not prepare the selected files. Check that the backend is running and try again.',
        tone: 'danger',
      });
    } finally {
      setLoading(false);
    }
  }, [dialog, projectId, fetchTree]);

  const pickAndUpload = useCallback((targetFolder = '') => {
    setUploadDropActive(false);
    setUploadDialog({ targetFolder });
  }, []);

  const handleUploadSelection = useCallback((fileList) => {
    const targetFolder = uploadDialog?.targetFolder || '';
    setUploadDialog(null);
    uploadFiles(targetFolder, fileList);
  }, [uploadDialog, uploadFiles]);

  const handleDroppedUpload = useCallback(async (targetFolder, dataTransfer) => {
    try {
      const items = await collectDroppedItems(dataTransfer);
      if (items.length) await uploadFiles(targetFolder, items);
    } catch (error) {
      console.error(error);
      await dialog.alert({ title: 'Folder could not be read', message: 'TexOwl could not read the dropped files or folder.', tone: 'danger' });
    }
  }, [dialog, uploadFiles]);

  const handleCreateFile = useCallback(async (prefix = '') => {
    const name = await dialog.prompt({
      title: 'Create a new file',
      message: prefix ? `The file will be created inside ${prefix}/.` : 'Add a file to this project. Folder prefixes are created automatically.',
      label: 'File name',
      placeholder: prefix ? 'section1.tex' : 'chapters/chapter1.tex',
      hint: 'Supported examples: main.tex, references.bib, notes.txt, README.md',
      confirmLabel: 'Create file',
      validate: validateNewFilePath,
    });
    if (!name) return;
    const full = prefix ? `${prefix}/${name}` : name;
    try {
      await api.post(`/projects/${projectId}/files`, { path: full });
      fetchTree();
    } catch (err) {
      await dialog.alert({ title: 'File not created', message: err.response?.data?.message || 'TexOwl could not create this file.', tone: 'danger' });
    }
  }, [dialog, projectId, fetchTree]);

  const handleCreateFolder = useCallback(async (prefix = '') => {
    const name = await dialog.prompt({
      title: 'Create a new folder',
      message: prefix ? `The folder will be created inside ${prefix}/.` : 'Organize your project files into a new folder.',
      label: 'Folder name',
      placeholder: 'images',
      confirmLabel: 'Create folder',
      validate: (value) => value.startsWith('/') || value.includes('\\') || value.split('/').includes('..')
        ? 'Use a relative folder name without backslashes or “..”.'
        : null,
    });
    if (!name) return;
    const full = prefix ? `${prefix}/${name}` : name;
    try {
      await api.post(`/projects/${projectId}/files`, { path: full, isFolder: true });
      fetchTree();
    } catch (err) {
      await dialog.alert({ title: 'Folder not created', message: err.response?.data?.message || 'TexOwl could not create this folder.', tone: 'danger' });
    }
  }, [dialog, projectId, fetchTree]);

  const handleRename = useCallback(async (node) => {
    const extensionIndex = node.type === 'file' ? node.name.lastIndexOf('.') : -1;
    const fixedExtension = extensionIndex > 0 ? node.name.slice(extensionIndex) : '';
    const editableName = fixedExtension ? node.name.slice(0, extensionIndex) : node.name;
    const enteredName = await dialog.prompt({
      title: `Rename ${node.type}`,
      message: fixedExtension
        ? `Choose a new name for “${node.name}”. Its ${fixedExtension} file type is protected.`
        : `Choose a new name for “${node.name}”.`,
      label: fixedExtension ? 'File name (without extension)' : 'New name',
      defaultValue: editableName,
      hint: fixedExtension ? `The extension stays ${fixedExtension}.` : undefined,
      confirmLabel: 'Rename',
      validate: (value) => value.includes('/') || value.includes('\\') || value === '..'
        ? 'Enter a name only, without slashes or “..”.'
        : null,
    });
    // The extension is added to what was typed, unless it was typed too
    // ("refs.bib" must not become "refs.bib.bib").
    const typedExtension = Boolean(fixedExtension) && Boolean(enteredName)
      && enteredName.length > fixedExtension.length
      && enteredName.toLowerCase().endsWith(fixedExtension.toLowerCase());
    const baseName = typedExtension ? enteredName.slice(0, -fixedExtension.length) : enteredName;
    const newName = enteredName ? `${baseName}${fixedExtension}` : '';
    if (!newName || newName === node.name) return;
    const dir = node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '';
    const newPath = dir ? `${dir}/${newName}` : newName;
    try {
      // An edit still waiting for autosave is written under the old name first.
      await onBeforeFileChange?.();
      await api.patch(`${projectFileUrl(projectId, node.path)}/move`, { newPath });
      onFileRenamed?.(node.path, newPath, node.type === 'folder');
      fetchTree();
    } catch (err) {
      await dialog.alert({ title: 'Rename failed', message: err.response?.data?.message || 'TexOwl could not rename this item.', tone: 'danger' });
    }
  }, [dialog, projectId, fetchTree, onFileRenamed, onBeforeFileChange]);

  const handleDelete = useCallback(async (node) => {
    const what = node.type === 'folder' ? `the folder "${node.name}" and everything inside it` : `"${node.name}"`;
    const confirmed = await dialog.confirm({
      title: `Delete ${node.type}?`,
      message: `Delete ${what}?\n\nTexOwl will save a safety checkpoint first, so you can restore it from Project history.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await onBeforeFileChange?.(); // the safety checkpoint then holds the last edit
      const res = await api.delete(projectFileUrl(projectId, node.path));
      onFileDeleted?.(node.path, node.type === 'folder', res.data?.mainFile);
      fetchTree();
    } catch (err) {
      await dialog.alert({ title: 'Delete failed', message: err.response?.data?.message || 'TexOwl could not delete this item.', tone: 'danger' });
    }
  }, [dialog, projectId, fetchTree, onFileDeleted, onBeforeFileChange]);

  const handleDownload = useCallback((node) => {
    window.open(`${api.defaults.baseURL}${projectFileUrl(projectId, node.path)}?download=1`, '_blank');
  }, [projectId]);

  const handleMove = useCallback(async (filePath, targetFolder) => {
    const fileName = filePath.split('/').pop();
    const newPath = targetFolder ? `${targetFolder}/${fileName}` : fileName;
    if (newPath === filePath) return;
    try {
      await onBeforeFileChange?.();
      await api.patch(`${projectFileUrl(projectId, filePath)}/move`, { newPath });
      onFileRenamed?.(filePath, newPath, false);
      fetchTree();
    } catch (err) {
      console.error(err);
      await dialog.alert({ title: 'Move failed', message: err.response?.data?.message || 'TexOwl could not move this file.', tone: 'danger' });
    }
  }, [dialog, projectId, fetchTree, onFileRenamed, onBeforeFileChange]);

  // ------- context menu -------

  const openMenu = useCallback((e, node) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, node });
  }, []);

  const menuItems = useMemo(() => {
    if (!menu) return [];
    const node = menu.node;
    const createItems = (prefix) => [
      { label: 'New file', icon: <Plus size={14} />, onClick: () => handleCreateFile(prefix) },
      { label: 'New folder', icon: <FolderPlus size={14} />, onClick: () => handleCreateFolder(prefix) },
      { label: 'Upload', icon: <Upload size={14} />, onClick: () => pickAndUpload(prefix) },
    ];

    if (!node) return createItems('');

    if (node.type === 'folder') {
      return [
        { label: 'Rename', icon: <Pencil size={14} />, onClick: () => handleRename(node) },
        { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onClick: () => handleDelete(node) },
        { divider: true },
        ...createItems(node.path),
      ];
    }

    const isTex = /\.tex$/i.test(node.name);
    return [
      { label: 'Rename', icon: <Pencil size={14} />, onClick: () => handleRename(node) },
      { label: 'Download', icon: <Download size={14} />, onClick: () => handleDownload(node) },
      ...(isTex ? [{
        label: node.path === mainFile ? 'Main document ✓' : 'Set as main document',
        icon: <Home size={14} />,
        disabled: node.path === mainFile,
        onClick: () => onSetMainFile?.(node.path),
      }] : []),
      { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onClick: () => handleDelete(node) },
      { divider: true },
      ...createItems(node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : ''),
    ];
  }, [menu, mainFile, handleCreateFile, handleCreateFolder, pickAndUpload, handleRename, handleDelete, handleDownload, onSetMainFile]);

  // ------- lifecycle -------

  useEffect(() => {
    fetchTree();

    const handleNewFile = () => handleCreateFile('');
    const handleNewFolder = () => handleCreateFolder('');
    const handleUpload = () => pickAndUpload('');
    const handleRefresh = () => fetchTree();

    window.addEventListener('texowl:new-file', handleNewFile);
    window.addEventListener('texowl:new-folder', handleNewFolder);
    window.addEventListener('texowl:upload-file', handleUpload);
    window.addEventListener('texowl:refresh-tree', handleRefresh);

    return () => {
      window.removeEventListener('texowl:new-file', handleNewFile);
      window.removeEventListener('texowl:new-folder', handleNewFolder);
      window.removeEventListener('texowl:upload-file', handleUpload);
      window.removeEventListener('texowl:refresh-tree', handleRefresh);
    };
  }, [projectId, fetchTree, handleCreateFile, handleCreateFolder, pickAndUpload]);

  useEffect(() => {
    const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
    const onDragOver = (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      if (!uploadDialog) setBrowserDropActive(true);
    };
    const onDragLeave = (event) => {
      if (!event.relatedTarget) setBrowserDropActive(false);
    };
    const onDrop = (event) => {
      if (!hasFiles(event) || uploadDialog || event.defaultPrevented) return;
      event.preventDefault();
      setBrowserDropActive(false);
      handleDroppedUpload('', event.dataTransfer);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleDroppedUpload, uploadDialog]);

  return (
    <div className="w-[280px] h-full bg-panel flex flex-col flex-shrink-0 z-10">
      {/* Tab Bar */}
      <div className="flex border-b border-line bg-panel">
        <button
          onClick={() => setActiveTab('files')}
          className={`flex-1 py-2 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors border-b-2 ${activeTab === 'files' ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}
        >
          <File size={13} /> Files
        </button>
        <button
          onClick={() => setActiveTab('toc')}
          className={`flex-1 py-2 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors border-b-2 ${activeTab === 'toc' ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}
        >
          <List size={13} /> Structure
        </button>
      </div>

      {activeTab === 'files' ? (
        <>
          {/* Files Header */}
          <div className="px-3 py-2 border-b border-line flex justify-between items-center text-muted sticky top-0 bg-panel z-10">
            <span className="text-[11px] font-bold uppercase tracking-wider">Project Files</span>
            <div className="flex gap-1">
              <button onClick={() => handleCreateFile('')} title="New File" className="p-1 hover:bg-sel rounded transition">
                <Plus size={14} />
              </button>
              <button onClick={() => handleCreateFolder('')} title="New Folder" className="p-1 hover:bg-sel rounded transition">
                <FolderPlus size={14} />
              </button>
              <button onClick={() => pickAndUpload('')} title="Upload files" className="p-1 hover:bg-sel rounded transition text-accent hover:text-accent-hi">
                <Upload size={14} />
              </button>
            </div>
          </div>
          <div
            tabIndex={-1}
            className={`file-tree group/tree p-2 flex-1 pt-2 overflow-y-auto outline-none transition-colors ${treeDragOver ? 'bg-accent/5 ring-2 ring-inset ring-accent/30' : ''}`}
            onContextMenu={(e) => { if (e.target === e.currentTarget) openMenu(e, null); }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setTreeDragOver(true); }
            }}
            onDragLeave={(e) => { if (e.target === e.currentTarget) setTreeDragOver(false); }}
            onDrop={(e) => {
              setTreeDragOver(false);
              if (e.dataTransfer.files?.length) {
                e.preventDefault();
                e.stopPropagation();
                handleDroppedUpload('', e.dataTransfer);
              }
            }}
          >
            {loading ? (
              <div className="text-center text-muted text-sm mt-4">Loading tree...</div>
            ) : tree.length === 0 ? (
               <div className="text-center text-muted text-sm mt-4">
                 <p>No files yet.</p>
                 <p className="text-xs mt-2 opacity-70">Drop files here or use the buttons above.</p>
               </div>
            ) : (
              tree.map(node => (
                <FileNode key={node.path} node={node} onSelect={onSelectFile} activeFile={activeFile}
                  mainFile={mainFile} onMove={handleMove} onMenu={openMenu} onDropFiles={handleDroppedUpload} />
              ))
            )}
          </div>
        </>
      ) : (
        /* Table of Contents Panel */
        <div className="flex-1 overflow-y-auto">
          <div className="px-3 py-2 border-b border-line sticky top-0 bg-panel z-10">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted">Document Structure</span>
          </div>
          {tocItems.length === 0 ? (
            <div className="text-center text-muted text-sm mt-8 px-4">
              <List size={28} className="mx-auto mb-2 opacity-30" />
              <p>No sections found.</p>
              <p className="text-xs mt-1 opacity-70">Open a .tex file with \section, \subsection, etc.</p>
            </div>
          ) : (
            <div className="py-2">
              {tocItems.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => onJumpToChar && onJumpToChar(item.index)}
                  style={{ paddingLeft: `${12 + (tocIndent[item.type] || 0) * 14}px` }}
                  className="w-full py-1.5 pr-3 text-sm text-left flex items-start gap-1.5 hover:bg-sel active:bg-sel transition-colors group rounded cursor-pointer"
                  title={`Jump to \\${item.type}{${item.title}}`}
                >
                  <span className="text-muted/60 text-xs mt-0.5 shrink-0 select-none group-hover:text-accent transition-colors">
                    {item.type === 'chapter' ? '§' : item.type === 'section' ? '§' : item.type === 'subsection' ? '§§' : '§§§'}
                  </span>
                  <span className={`${tocColor[item.type] || 'text-muted'} text-[13px] leading-5 truncate group-hover:text-accent transition-colors`}>
                    {item.title}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {browserDropActive && !uploadDialog && (
        <div className="pointer-events-none fixed inset-0 z-[180] flex items-center justify-center bg-well/80 p-8 backdrop-blur-sm">
          <div className="flex min-h-56 w-full max-w-xl flex-col items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-panel/95 px-8 text-center shadow-2xl">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <Upload size={27} />
            </div>
            <p className="text-xl font-bold text-ink">Drop files or folders to upload</p>
            <p className="mt-2 text-sm text-muted">They will be added to the project root.</p>
          </div>
        </div>
      )}

      {uploadDialog && (
        <div className="fixed inset-0 z-[210] flex items-center justify-center p-4" role="presentation">
          <div className="absolute inset-0 bg-well/80 backdrop-blur-sm" onClick={() => setUploadDialog(null)} />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-dialog-title"
            className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl"
          >
            <div className="h-1 bg-accent" />
            <div className="p-6">
              <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent">
                  <Upload size={21} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 id="upload-dialog-title" className="text-lg font-bold text-ink">Add files</h2>
                  <p className="mt-1 text-sm text-muted">
                    {uploadDialog.targetFolder
                      ? <>Upload into <span className="font-semibold text-ink">{uploadDialog.targetFolder}/</span></>
                      : 'Upload into the project root.'}
                  </p>
                </div>
                <button
                  onClick={() => setUploadDialog(null)}
                  aria-label="Close upload dialog"
                  title="Close"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-sel hover:text-ink"
                >
                  <X size={18} />
                </button>
              </div>

              <div
                className={`mt-6 flex min-h-52 flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 text-center transition-colors ${uploadDropActive ? 'border-accent bg-accent/10' : 'border-line bg-surface hover:border-accent/60'}`}
                onDragOver={(event) => {
                  if (!Array.from(event.dataTransfer.types || []).includes('Files')) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setUploadDropActive(true);
                }}
                onDragLeave={(event) => {
                  event.stopPropagation();
                  setUploadDropActive(false);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const targetFolder = uploadDialog.targetFolder || '';
                  setUploadDropActive(false);
                  setUploadDialog(null);
                  handleDroppedUpload(targetFolder, event.dataTransfer);
                }}
              >
                <Upload size={31} className="text-accent" />
                <p className="mt-3 text-base font-bold text-ink">Drag and drop files or folders here</p>
                <p className="mt-1 text-xs text-muted">Folder structure is preserved.</p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-accent-ink transition-colors hover:bg-accent-hi"
                  >
                    Select files
                  </button>
                  <button
                    onClick={() => folderInputRef.current?.click()}
                    className="rounded-lg border border-line bg-panel px-4 py-2 text-sm font-bold text-ink transition-colors hover:bg-sel"
                  >
                    Select folder
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={ALLOWED_EXTS.join(',')}
                  className="hidden"
                  onChange={(event) => {
                    const files = Array.from(event.target.files || []);
                    event.target.value = '';
                    handleUploadSelection(files);
                  }}
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  accept={ALLOWED_EXTS.join(',')}
                  className="hidden"
                  {...{ webkitdirectory: '', directory: '' }}
                  onChange={(event) => {
                    const files = Array.from(event.target.files || []);
                    event.target.value = '';
                    handleUploadSelection(files);
                  }}
                />
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-xl border border-line bg-surface px-3.5 py-3 text-xs text-muted">
                <ShieldCheck size={16} className="mt-0.5 flex-shrink-0 text-accent" />
                <p>Safe LaTeX sources, Markdown, PDF, and images only. Generated .aux, .log, and similar build files are skipped automatically.</p>
              </div>
            </div>
          </section>
        </div>
      )}

      {menu && <ContextMenu items={menuItems} pos={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
