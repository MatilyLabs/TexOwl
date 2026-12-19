import React, { Suspense, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Cloud, FolderOpen, Home, Info, Moon, PlusCircle, Search, Settings, Sun, X,
} from 'lucide-react';
import api from '../../services/api.js';
import useTheme from '../../hooks/useTheme.js';
import { useDialog } from '../Common/DialogProvider.jsx';
import TexOwlLogo from '../Brand/TexOwlLogo.jsx';
import CreateProjectModal from '../Projects/CreateProjectModal.jsx';
import SidebarShareCard from '../Dashboard/SidebarShareCard.jsx';
import { checkForUpdate, isDesktop } from '../../services/desktop.js';

const UPDATE_KEY = 'texowl-update-available';

/** Desktop app: look for a new version once per session and remember the answer. */
function useAvailableUpdate() {
  const [version, setVersion] = useState(() => {
    try { return sessionStorage.getItem(UPDATE_KEY); } catch { return null; }
  });
  useEffect(() => {
    if (!isDesktop()) return;
    try { if (sessionStorage.getItem(`${UPDATE_KEY}-checked`)) return; } catch { /* ignore */ }
    checkForUpdate().then((result) => {
      try {
        sessionStorage.setItem(`${UPDATE_KEY}-checked`, '1');
        if (result.available) sessionStorage.setItem(UPDATE_KEY, result.version || 'new');
      } catch { /* ignore */ }
      if (result.available) setVersion(result.version || 'new');
    }).catch(() => {});
  }, []);
  return version;
}

/** Content stops growing at a comfortable reading width and centres on wide screens. */
export const CONTENT_WIDTH = 'mx-auto w-full max-w-5xl';

const NAV = [
  { to: '/app/dashboard', label: 'Dashboard', icon: Home },
  { to: '/app/projects', label: 'All Projects', icon: FolderOpen },
  { to: '/app/sync', label: 'Cloud sync', icon: Cloud },
  { to: '/app/setup', label: 'TeX setup', icon: Settings },
  { to: '/app/about', label: 'About', icon: Info },
];

const PROJECT_LIST_PATHS = ['/app/dashboard', '/app/projects'];
const SIDEBAR_KEY = 'texowl-sidebar-open';

const PageFallback = () => <div className="py-16 text-center text-sm font-medium text-muted animate-pulse">Loading…</div>;

function Hamburger({ wide = 'w-6', narrow = 'w-4' }) {
  return (
    <>
      <div className={`${wide} h-0.5 bg-ink mb-1`} />
      <div className={`${narrow} h-0.5 bg-ink mb-1`} />
      <div className={`${wide} h-0.5 bg-ink`} />
    </>
  );
}

/**
 * The frame shared by every page outside the editor: sidebar, top bar
 * (project search, theme) and a centred content column. Pages render in
 * the <Outlet /> and get { query, setQuery, openCreate } as outlet context.
 */
export default function MainLayout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const dialog = useDialog();
  const { isDark, toggleTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createStep, setCreateStep] = useState('select');
  const openCreate = (step = 'select') => {
    setCreateStep(typeof step === 'string' ? step : 'select');
    setCreateOpen(true);
  };
  const updateVersion = useAvailableUpdate();
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_KEY) !== '0'; } catch { return true; }
  });

  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? '1' : '0'); } catch { /* ignore */ }
  }, [sidebarOpen]);

  const current = NAV.find((item) => pathname.startsWith(item.to));
  const onProjectList = PROJECT_LIST_PATHS.includes(pathname);

  // Searching from another page jumps to the full project list.
  const search = (value) => {
    setQuery(value);
    if (value.trim() && !onProjectList) navigate('/app/projects');
  };

  const createProject = async (data) => {
    try {
      const res = await api.post('/projects', { name: data.name, template: data.template, compiler: data.compiler, location: data.location });
      if (res.data?.data) navigate(`/app/editor/${res.data.data.id}`);
    } catch (err) {
      await dialog.alert({ title: 'Project not created', message: err.response?.data?.message || 'TexOwl could not create the project.', tone: 'danger' });
    }
  };

  return (
    <div className="flex h-screen bg-well font-sans overflow-hidden text-ink">
      {/* Sidebar */}
      <aside className={`${sidebarOpen ? 'w-64' : 'w-0'} overflow-hidden bg-panel border-r border-line flex flex-col flex-shrink-0 h-full transition-all duration-300`}>
        <div className="w-64 flex flex-col h-full overflow-y-auto">
          <div className="h-20 flex items-center px-6 flex-shrink-0">
            <NavLink to="/app/dashboard" aria-label="TexOwl dashboard"><TexOwlLogo className="h-10 w-auto text-ink" /></NavLink>
          </div>

          <button onClick={() => setSidebarOpen(false)} className="px-6 pb-4 cursor-pointer hover:opacity-70 transition-opacity text-left" title="Collapse sidebar">
            <Hamburger />
          </button>

          <nav className="flex-1 mt-4 px-4" aria-label="Main">
            <button
              onClick={() => openCreate()}
              className="w-full flex items-center gap-3 px-4 py-3 bg-accent text-accent-ink hover:bg-accent-hi transition-colors rounded-xl font-bold shadow-lg shadow-accent/10"
            >
              <PlusCircle size={20} />
              <span>Create Project</span>
            </button>

            <ul className="mt-6 space-y-1">
              {NAV.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    className={({ isActive }) => `flex items-center gap-4 px-4 py-3 rounded-xl transition-colors ${isActive ? 'bg-sel text-ink font-bold' : 'text-muted font-semibold hover:text-ink hover:bg-sel/50'}`}
                  >
                    <Icon size={20} /><span>{label}</span>
                    {to === '/app/about' && updateVersion && (
                      <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold text-accent-ink" title={`TexOwl ${updateVersion} is available`}>Update</span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <SidebarShareCard />
        </div>
      </aside>

      {/* Main column */}
      <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
        <header className="h-20 flex items-center px-8 flex-shrink-0 z-10 relative">
          {!sidebarOpen && (
            <button onClick={() => setSidebarOpen(true)} className="mr-4 hover:opacity-70 transition-opacity" title="Open sidebar">
              <Hamburger wide="w-5" narrow="w-3.5" />
            </button>
          )}
          <div className={`${CONTENT_WIDTH} flex items-center justify-between gap-4`}>
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-4 top-2.5 text-muted" size={18} />
              <input
                type="text"
                placeholder="Search projects..."
                value={query}
                onChange={(e) => search(e.target.value)}
                className="w-full bg-panel text-ink placeholder-muted text-sm border border-line rounded-full py-2.5 pl-12 pr-10 focus:ring-2 focus:ring-accent focus:border-accent outline-none transition-shadow"
              />
              {query && (
                <button onClick={() => setQuery('')} title="Clear search" className="absolute right-3 top-2.5 text-muted hover:text-ink">
                  <X size={16} />
                </button>
              )}
            </div>
            <button
              onClick={toggleTheme}
              title={isDark ? 'Switch to Porcelain (light)' : 'Switch to Midnight Harbor (dark)'}
              className="p-2.5 text-muted hover:text-ink bg-panel border border-line rounded-full transition-colors"
            >
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-8 pb-8">
          <div className={CONTENT_WIDTH}>
            <div className="text-xs font-bold text-muted mb-6 tracking-wide flex items-center gap-2 uppercase">
              <Home size={12} />
              {current && current.to !== '/app/dashboard' ? (
                <>
                  <NavLink to="/app/dashboard" className="hover:text-ink">Home</NavLink>
                  <span className="opacity-50">›</span>
                  <span className="text-ink">{current.label}</span>
                </>
              ) : (
                <>Home <span className="opacity-50">›</span> <span className="text-ink">Dashboard</span></>
              )}
            </div>
            <Suspense fallback={<PageFallback />}>
              <Outlet context={{ query, setQuery, openCreate }} />
            </Suspense>
          </div>
        </main>
      </div>

      <CreateProjectModal
        isOpen={createOpen}
        initialStep={createStep}
        onClose={() => setCreateOpen(false)}
        onCreate={createProject}
        onImported={(project) => navigate(`/app/editor/${project.id}`)}
      />
    </div>
  );
}
