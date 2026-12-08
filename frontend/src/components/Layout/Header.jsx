import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BookOpen, Bug, ChartBar, Check, ChevronDown, Code2, Copy, FileArchive, Lightbulb,
  FilePlus, FileSearch, FileType, FolderPlus, Github, HelpCircle, Home, Menu,
  Moon, Play, RefreshCw, Settings, Sun, Upload, WrapText, Wrench, ZoomIn, ZoomOut,
} from 'lucide-react';
import useTheme from '../../hooks/useTheme.js';
import { useSettingsStore } from '../../store/settingsStore.js';
import { useDialog } from '../Common/DialogProvider.jsx';
import TexOwlLogo from '../Brand/TexOwlLogo.jsx';
import SyncMenu from '../Sync/SyncMenu.jsx';
import api from '../../services/api.js';
import { BUG_URL, FEATURE_URL } from '../../services/desktop.js';
import { GITHUB_PUSH_EVENT } from '../../services/github.js';

const dispatchEditorEvent = (name, detail) => {
  window.dispatchEvent(new CustomEvent(name, { detail }));
};

function HeaderMenu({ label, items, open, onToggle, onClose }) {
  return (
    <div className="relative">
      <button
        onClick={onToggle}
        className={`flex items-center gap-1 rounded px-3 py-1.5 text-sm font-semibold transition-colors ${open ? 'bg-sel text-ink' : 'text-muted hover:bg-sel hover:text-ink'}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {label}
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-10 z-[100] w-72 overflow-hidden rounded-xl border border-line bg-panel py-1.5 shadow-2xl">
          {items.map((item, index) => item.divider ? (
            <div key={`divider-${index}`} className="mx-2 my-1 h-px bg-line" />
          ) : (
            <button
              key={item.label}
              role="menuitem"
              onClick={() => {
                onClose();
                item.onClick();
              }}
              className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm font-medium text-muted transition-colors hover:bg-sel hover:text-ink"
            >
              <span className="flex w-4 flex-shrink-0 justify-center text-muted">{item.icon}</span>
              <span className="min-w-0 flex-1">{item.label}</span>
              {item.checked && <Check size={14} className="text-accent" />}
              {item.shortcut && <span className="text-[10px] font-semibold text-muted/70">{item.shortcut}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Header() {
  const { id } = useParams();
  const navigate = useNavigate();
  const dialog = useDialog();
  const { isDark, toggleTheme } = useTheme();
  const { fontSize, setFontSize, wordWrap, setWordWrap } = useSettingsStore();
  const [openMenu, setOpenMenu] = useState(null);
  const menusRef = useRef(null);

  useEffect(() => {
    const closeOutside = (event) => {
      if (menusRef.current && !menusRef.current.contains(event.target)) setOpenMenu(null);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  // Text typed just now is written first, so a copy or a download of the
  // project holds it (the editor sets this while a project is open).
  const saveFirst = async () => {
    try { await window.texowlBeforeUpdate?.(); } catch { /* the copy is made from what is on disk */ }
  };

  const duplicateProject = async () => {
    try {
      await saveFirst();
      const response = await api.post(`/projects/${id}/duplicate`);
      if (response.data?.data?.id) navigate(`/app/editor/${response.data.data.id}`);
    } catch (error) {
      await dialog.alert({
        title: 'Project not duplicated',
        message: error.response?.data?.message || 'TexOwl could not make a copy of this project.',
        tone: 'danger',
      });
    }
  };

  const menus = useMemo(() => ({
    File: [
      { label: 'New file', icon: <FilePlus size={14} />, onClick: () => dispatchEditorEvent('texowl:new-file') },
      { label: 'New folder', icon: <FolderPlus size={14} />, onClick: () => dispatchEditorEvent('texowl:new-folder') },
      { label: 'Add files or folder', icon: <Upload size={14} />, onClick: () => dispatchEditorEvent('texowl:upload-file') },
      { divider: true },
      { label: 'Download project source', icon: <FileArchive size={14} />, onClick: async () => { await saveFirst(); window.open(`${api.defaults.baseURL}/projects/${id}/zip`, '_blank'); } },
      { label: 'Download compiled PDF', icon: <FileType size={14} />, onClick: () => window.open(`${api.defaults.baseURL}/projects/${id}/pdf?download=1`, '_blank') },
    ],
    View: [
      { label: 'Toggle file panel', icon: <Menu size={14} />, onClick: () => dispatchEditorEvent('texowl:toggle-sidebar') },
      { label: 'Find in active file', icon: <FileSearch size={14} />, shortcut: 'Ctrl F', onClick: () => dispatchEditorEvent('texowl:search-editor') },
      { label: 'Word wrap', icon: <WrapText size={14} />, checked: wordWrap, onClick: () => setWordWrap(!wordWrap) },
      { divider: true },
      { label: 'Increase editor text', icon: <ZoomIn size={14} />, onClick: () => setFontSize(Math.min(24, fontSize + 1)) },
      { label: 'Decrease editor text', icon: <ZoomOut size={14} />, onClick: () => setFontSize(Math.max(10, fontSize - 1)) },
      { label: isDark ? 'Use Porcelain appearance' : 'Use Midnight Harbor appearance', icon: isDark ? <Sun size={14} /> : <Moon size={14} />, onClick: toggleTheme },
    ],
    Project: [
      { label: 'Compile document', icon: <Play size={14} />, shortcut: 'Ctrl Enter', onClick: () => dispatchEditorEvent('texowl:compile') },
      { label: 'Recompile from scratch', icon: <RefreshCw size={14} />, onClick: () => dispatchEditorEvent('texowl:compile', { clean: true }) },
      { label: 'Project settings', icon: <Settings size={14} />, onClick: () => dispatchEditorEvent('texowl:project-settings') },
      { divider: true },
      { label: 'Word count', icon: <ChartBar size={14} />, onClick: () => dispatchEditorEvent('texowl:request-word-count') },
      { label: 'Make a project copy', icon: <Copy size={14} />, onClick: duplicateProject },
      { divider: true },
      { label: 'Push to GitHub', icon: <Github size={14} />, onClick: () => dispatchEditorEvent(GITHUB_PUSH_EVENT) },
    ],
    Help: [
      { label: 'TeX setup and packages', icon: <Wrench size={14} />, onClick: () => navigate('/app/setup') },
      {
        label: 'Keyboard shortcuts', icon: <Code2 size={14} />, onClick: () => dialog.alert({
          title: 'Keyboard shortcuts',
          message: 'Ctrl+S  Save active file\nCtrl+Enter  Compile document\nCtrl+F  Find in active file\nCtrl+Alt+J  Jump from source to PDF\nRight-click  Context actions',
        }),
      },
      {
        label: 'Supported file types', icon: <BookOpen size={14} />, onClick: () => dialog.alert({
          title: 'Supported project files',
          message: 'Editable text: .tex, .bib, .txt, .md, .sty, .cls\nLaTeX companions: .bst, .bbl, .def, .cfg, .bbx, .cbx, .lbx, .dtx, .ins, .ltx, .fd, .clo, .ldf, .ist\nData and figure code: .csv, .dat, .tsv, .tikz, .pgf, .pdf_tex, .lua, .xmpdata\nDocuments, images and fonts: .pdf, .png, .jpg, .jpeg, .webp, .eps, .otf, .ttf\n\nGenerated .aux, .log, and similar build files are skipped. Active web formats such as HTML, XML, and SVG are not accepted.',
        }),
      },
      { divider: true },
      { label: 'Check for updates', icon: <RefreshCw size={14} />, onClick: () => navigate('/app/about') },
      { label: 'Report a bug', icon: <Bug size={14} />, onClick: () => window.open(BUG_URL, '_blank', 'noopener,noreferrer') },
      { label: 'Request a feature', icon: <Lightbulb size={14} />, onClick: () => window.open(FEATURE_URL, '_blank', 'noopener,noreferrer') },
      // Version, licence and the AGPL notices live on the About page.
      { label: 'About TexOwl', icon: <HelpCircle size={14} />, onClick: () => navigate('/app/about') },
    ],
  }), [dialog, duplicateProject, fontSize, id, isDark, navigate, setFontSize, setWordWrap, toggleTheme, wordWrap]);

  return (
    <header className="relative z-50 flex h-14 flex-shrink-0 items-center justify-between border-b border-line bg-chrome px-4">
      <div className="flex items-center gap-4">
        <Link to="/app/dashboard" className="group flex items-center text-ink transition-opacity hover:opacity-80" aria-label="TexOwl dashboard">
          <TexOwlLogo className="h-8 w-auto" />
        </Link>

        {id && (
          <nav ref={menusRef} aria-label="Editor menus" className="ml-4 hidden h-full items-center gap-0.5 md:flex">
            {Object.entries(menus).map(([label, items]) => (
              <HeaderMenu
                key={label}
                label={label}
                items={items}
                open={openMenu === label}
                onToggle={() => setOpenMenu((current) => current === label ? null : label)}
                onClose={() => setOpenMenu(null)}
              />
            ))}
          </nav>
        )}
      </div>

      <div className="flex items-center gap-4">
        {id && <SyncMenu projectId={id} />}
        <button
          onClick={toggleTheme}
          title={isDark ? 'Switch to Porcelain (light)' : 'Switch to Midnight Harbor (dark)'}
          className="rounded-full p-2 text-muted transition-colors hover:bg-sel hover:text-ink"
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <Link to="/app/dashboard" className="mr-2 flex items-center gap-2 text-sm font-semibold text-muted transition-colors hover:text-ink">
          <Home size={16} /> Dashboard
        </Link>
      </div>
    </header>
  );
}
