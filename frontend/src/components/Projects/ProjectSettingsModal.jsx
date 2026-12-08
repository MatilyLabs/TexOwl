import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import api from '../../services/api.js';
import { useDialog } from '../Common/DialogProvider.jsx';
import { useEscapeToClose } from '../Common/useEscapeToClose.js';

const COMPILERS = ['pdflatex', 'xelatex', 'lualatex'];

/**
 * Per-project settings (Overleaf's Settings → Compiler section):
 * main document dropdown (all .tex files) + compiler engine.
 */
export default function ProjectSettingsModal({ projectId, project, onClose, onSaved }) {
  const dialog = useDialog();
  const [texFiles, setTexFiles] = useState([]);
  // Empty when the project has no main document (it was deleted).
  const [mainFile, setMainFile] = useState(project?.main_file || '');
  const [compiler, setCompiler] = useState(project?.compiler || 'pdflatex');
  const [name, setName] = useState(project?.name || '');
  const [saving, setSaving] = useState(false);
  const modalRef = useRef(null);
  useEscapeToClose(modalRef, onClose);

  useEffect(() => {
    // Flatten the tree to list every .tex file as a main-document candidate
    api.get(`/projects/${projectId}/files`).then((res) => {
      const out = [];
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n.type === 'folder') walk(n.children || []);
          else if (/\.tex$/i.test(n.name)) out.push(n.path);
        }
      };
      walk(res.data.data || []);
      setTexFiles(out);
    }).catch(() => {});
  }, [projectId]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.put(`/projects/${projectId}`, {
        name: name.trim() || undefined,
        // Sent only when changed: an unchanged main document that no longer
        // exists must not stop the name or compiler from being saved.
        main_file: mainFile && mainFile !== project?.main_file ? mainFile : undefined,
        compiler,
      });
      onSaved?.(res.data.data);
      onClose();
    } catch (err) {
      await dialog.alert({
        title: 'Settings not saved',
        message: err.response?.data?.message || 'TexOwl could not save these project settings.',
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-well/70 backdrop-blur-md" onClick={onClose} />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Project settings"
        className="relative w-full max-w-md bg-panel border border-line rounded-2xl shadow-2xl p-6"
      >
        <div className="flex justify-between items-start mb-5">
          <div>
            <h3 className="text-xl font-bold text-ink">Project Settings</h3>
            <p className="text-xs text-muted mt-1">Compilation and naming for this project.</p>
          </div>
          <button onClick={onClose} className="p-1.5 text-muted hover:text-ink hover:bg-sel rounded-full">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-5">
          <div>
            <label className="block text-[11px] font-bold text-muted uppercase tracking-wider mb-1.5">Project name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-surface border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-muted uppercase tracking-wider mb-1.5">Main document</label>
            <select
              value={mainFile}
              onChange={(e) => setMainFile(e.target.value)}
              className="w-full bg-surface border border-line rounded-lg px-3 py-2.5 text-sm text-ink outline-none focus:border-accent"
            >
              {!mainFile && <option value="">No main document. Choose one</option>}
              {mainFile && !texFiles.includes(mainFile) && <option value={mainFile}>{mainFile} (missing)</option>}
              {texFiles.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            <p className="text-[11px] text-muted mt-1.5">The file the compiler starts from. You can also right-click a .tex file in the tree.</p>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-muted uppercase tracking-wider mb-1.5">Compiler</label>
            <select
              value={compiler}
              onChange={(e) => setCompiler(e.target.value)}
              className="w-full bg-surface border border-line rounded-lg px-3 py-2.5 text-sm text-ink outline-none focus:border-accent"
            >
              {COMPILERS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>

        <div className="mt-6 pt-5 border-t border-line flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm font-semibold text-muted hover:text-ink rounded-lg hover:bg-sel transition-colors">
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="px-5 py-2 text-sm font-bold bg-accent text-accent-ink rounded-lg hover:bg-accent-hi transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
