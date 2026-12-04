import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import {
  ArrowRight, Copy, Edit, FileText, FolderOpen, Github, PlusCircle, Trash2,
} from 'lucide-react';
import api from '../../services/api.js';
import { useDialog } from '../Common/DialogProvider.jsx';
import { isFromGithub } from '../../services/github.js';

// Name | Last modified | Compiler | actions — fixed side columns keep every row aligned.
// Breakpoints are one step later than usual because the sidebar takes 16rem of the window.
const ROW_GRID = 'grid items-center gap-4 grid-cols-[minmax(0,1fr)_5.5rem] md:grid-cols-[minmax(0,1fr)_8.5rem_5.5rem] lg:grid-cols-[minmax(0,1fr)_8.5rem_6rem_5.5rem]';
const RECENT_COUNT = 5;

// SQLite timestamps are UTC without a zone marker.
const modifiedAt = (proj) => {
  const raw = proj.updated_at || proj.created_at;
  return raw && !/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw;
};

function formatModified(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return `Today, ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

const SORTS = {
  modified: { label: 'Last modified', compare: (a, b) => new Date(modifiedAt(b)) - new Date(modifiedAt(a)) },
  name: { label: 'Name', compare: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) },
  created: { label: 'Date created', compare: (a, b) => String(b.created_at).localeCompare(String(a.created_at)) },
};

/**
 * Project list. mode "recent" (Dashboard) shows the latest few projects;
 * mode "all" (All Projects) shows every project with sorting. A search
 * from the top bar always shows every match.
 */
export default function ProjectDashboard({ mode = 'recent', onLoaded }) {
  const dialog = useDialog();
  const navigate = useNavigate();
  const { query, openCreate } = useOutletContext();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState(() => {
    try { return localStorage.getItem('texowl-project-sort') || 'modified'; } catch { return 'modified'; }
  });

  useEffect(() => {
    api.get('/projects')
      .then((res) => {
        const list = res.data.data || [];
        setProjects(list);
        onLoaded?.(list);
      })
      .catch((err) => console.error('Failed to load projects', err))
      .finally(() => setLoading(false));
  }, []);

  const changeSort = (value) => {
    setSort(value);
    try { localStorage.setItem('texowl-project-sort', value); } catch { /* ignore */ }
  };

  const searching = Boolean(query.trim());
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? projects.filter((p) => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q))
      : projects;
    const order = mode === 'recent' && !searching ? SORTS.modified : SORTS[sort] || SORTS.modified;
    return [...filtered].sort(order.compare);
  }, [projects, query, searching, sort, mode]);

  const showAll = mode === 'all' || searching;
  const visible = showAll ? matches : matches.slice(0, RECENT_COUNT);

  const handleDelete = async (project, e) => {
    e.stopPropagation();
    // A project saved in a folder the user chose is only removed from the
    // list; its folder and files stay where they are.
    const confirmed = await dialog.confirm(project.location ? {
      title: 'Remove project from TexOwl?',
      message: `“${project.name}” will be removed from your project list, and its history in TexOwl is deleted.\n\nThe folder and its files stay on your computer:\n${project.location}`,
      confirmLabel: 'Remove from TexOwl',
      tone: 'danger',
    } : {
      title: 'Delete project?',
      message: `Permanently delete “${project.name}” and all of its files?\n\nThis action cannot be undone.`,
      confirmLabel: 'Delete project',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await api.delete(`/projects/${project.id}`);
      setProjects((current) => {
        const next = current.filter((p) => p.id !== project.id);
        onLoaded?.(next);
        return next;
      });
    } catch (err) {
      await dialog.alert({ title: 'Project not deleted', message: err.response?.data?.message || 'TexOwl could not delete this project.', tone: 'danger' });
    }
  };

  const handleDuplicate = async (id, e) => {
    e.stopPropagation();
    try {
      const res = await api.post(`/projects/${id}/duplicate`);
      if (res.data?.data?.id) navigate(`/app/editor/${res.data.data.id}`);
    } catch (err) {
      await dialog.alert({ title: 'Project not duplicated', message: err.response?.data?.message || 'TexOwl could not duplicate this project.', tone: 'danger' });
    }
  };

  const title = searching ? 'Search results' : mode === 'all' ? 'All Projects' : 'Recent projects';
  const count = searching ? matches.length : projects.length;

  return (
    <>
      <div className="bg-panel rounded-xl border border-line p-6 flex flex-col">
        <div className="flex justify-between items-center gap-4 mb-6">
          <h2 className="font-bold text-ink">{title}</h2>
          <div className="flex items-center gap-4">
            {mode === 'all' && projects.length > 1 && (
              <label className="flex items-center gap-2 text-xs font-semibold text-muted">
                Sort by
                <select
                  value={sort}
                  onChange={(e) => changeSort(e.target.value)}
                  className="bg-well border border-line rounded-lg px-2 py-1 text-xs font-semibold text-ink outline-none focus:border-accent"
                >
                  {Object.entries(SORTS).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
                </select>
              </label>
            )}
            <span className="text-xs font-semibold text-muted uppercase">{count} project{count === 1 ? '' : 's'}{searching ? ' found' : ''}</span>
          </div>
        </div>

        {loading ? (
          <div className="text-center text-muted py-12 text-sm font-medium">Loading projects...</div>
        ) : visible.length === 0 ? (
          <div className="text-center text-muted py-16 text-sm font-medium">
            {projects.length === 0 ? (
              <>
                <p className="mb-4">No projects yet.</p>
                <button onClick={openCreate} className="inline-flex items-center gap-2 bg-accent text-accent-ink font-bold px-5 py-2.5 rounded-xl hover:bg-accent-hi transition-colors">
                  <PlusCircle size={18} /> Create your first project
                </button>
              </>
            ) : 'No projects match your search.'}
          </div>
        ) : (
          <div>
            <div className={`${ROW_GRID} px-3 pb-2 mb-1 border-b border-line text-[11px] font-bold uppercase tracking-wider text-muted`}>
              <span>Name</span>
              <span className="hidden md:block">Last modified</span>
              <span className="hidden lg:block">Compiler</span>
              <span className="sr-only">Actions</span>
            </div>
            <div className="space-y-0.5">
              {visible.map((proj) => (
                <div key={proj.id} className={`${ROW_GRID} group hover:bg-sel px-3 py-2.5 rounded-lg transition-colors cursor-pointer`} onClick={() => navigate(`/app/editor/${proj.id}`)}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-sel group-hover:bg-panel flex items-center justify-center text-accent flex-shrink-0 transition-colors">
                      <FileText size={16} />
                    </div>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-bold text-ink text-sm">
                        <span className="truncate">{proj.name}</span>
                        {isFromGithub(proj) && <Github size={12} className="flex-shrink-0 text-muted" aria-label="Imported from GitHub" />}
                        {proj.location && <FolderOpen size={12} className="flex-shrink-0 text-muted" aria-label="Saved in your own folder" />}
                      </p>
                      {proj.description && <p className="text-xs text-muted truncate" title={proj.description}>{proj.description}</p>}
                    </div>
                  </div>
                  <p className="hidden md:block text-xs font-semibold text-muted" title={new Date(modifiedAt(proj)).toLocaleString()}>{formatModified(modifiedAt(proj))}</p>
                  <p className="hidden lg:block">
                    <span className="inline-block rounded-md bg-sel px-2 py-0.5 font-mono text-[11px] text-muted">{proj.compiler}</span>
                  </p>
                  <div className="flex justify-end gap-1 opacity-100 lg:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button title="Open" onClick={(e) => { e.stopPropagation(); navigate(`/app/editor/${proj.id}`); }} className="p-1.5 text-accent hover:bg-accent/10 rounded">
                      <Edit size={14} />
                    </button>
                    <button title="Duplicate" onClick={(e) => handleDuplicate(proj.id, e)} className="p-1.5 text-muted hover:bg-line/50 rounded">
                      <Copy size={14} />
                    </button>
                    <button title="Delete" onClick={(e) => handleDelete(proj, e)} className="p-1.5 text-danger hover:bg-danger/10 rounded">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!showAll && matches.length > RECENT_COUNT && (
          <Link to="/app/projects" className="mt-4 self-start inline-flex items-center gap-1.5 px-3 text-sm font-semibold text-accent hover:underline">
            View all {matches.length} projects <ArrowRight size={14} />
          </Link>
        )}
      </div>
    </>
  );
}
