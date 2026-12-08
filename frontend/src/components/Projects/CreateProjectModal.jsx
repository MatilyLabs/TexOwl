import React, { useEffect, useRef, useState } from 'react';
import {
  X, Plus, Upload, Github, ChevronRight,
  FileText, Layout, Presentation, GraduationCap, Mail, File,
  ArrowRight, Star, HardDrive, Zap,
} from 'lucide-react';
import { TEMPLATES, COMPILERS, DEFAULT_COMPILER } from '../../../../shared/constants.js';
import { GithubImportStep, ImportResult, UploadImportStep } from './ImportSteps.jsx';
import LocationPicker from './LocationPicker.jsx';
import { useEscapeToClose } from '../Common/useEscapeToClose.js';

/**
 * Create Project modal: a blank project from a template, a .zip / .tex
 * upload, or a GitHub repository.
 */
export default function CreateProjectModal({ isOpen, initialStep = 'select', onClose, onCreate, onImported }) {
  const [step, setStep] = useState(initialStep); // 'select' | 'blank' | 'upload' | 'github' | 'result'
  const [importResult, setImportResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const [projectName, setProjectName] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState('article');
  const [selectedCompiler, setSelectedCompiler] = useState(DEFAULT_COMPILER);
  const [location, setLocation] = useState(null); // null: TexOwl's projects folder

  // Opening straight at a step (e.g. "Import from GitHub" on the dashboard).
  useEffect(() => {
    if (isOpen) setStep(initialStep);
  }, [isOpen, initialStep]);

  const modalRef = useRef(null);
  const closeRef = useRef(null);
  useEscapeToClose(modalRef, () => closeRef.current?.(), isOpen);

  if (!isOpen) return null;

  const resetAndClose = () => {
    setStep('select');
    setImportResult(null);
    setProjectName('');
    setSelectedTemplate('article');
    setLocation(null);
    onClose();
  };
  closeRef.current = resetAndClose;

  const handleCreateBlank = async () => {
    if (!projectName.trim()) return;
    setLoading(true);
    await onCreate({
      type: 'blank',
      name: projectName.trim(),
      template: selectedTemplate,
      compiler: selectedCompiler,
      location: location || undefined,
    });
    setLoading(false);
    resetAndClose();
  };

  // Open the new project at once, unless some files were left out: then say which first.
  const handleImported = (result) => {
    if (result.skipped?.length) {
      setImportResult(result);
      setStep('result');
    } else {
      resetAndClose();
      onImported(result.data);
    }
  };

  const options = [
    {
      id: 'blank',
      title: 'Blank Project',
      description: 'Start from a clean template — article, thesis, beamer, and more.',
      icon: <Plus className="text-accent-ink" size={28} />,
    },
    {
      id: 'upload',
      title: 'Upload Project',
      description: 'Bring a .zip from Overleaf, GitHub or your disk, or a single .tex file.',
      icon: <Upload className="text-accent-ink" size={28} />,
    },
    {
      id: 'github',
      title: 'Import from GitHub',
      description: 'Copy a public or private repository into a new project.',
      icon: <Github className="text-accent-ink" size={28} />,
    },
  ];

  const getTemplateIcon = (id) => {
    switch (id) {
      case 'article': return <FileText size={18} />;
      case 'report': return <Layout size={18} />;
      case 'beamer': return <Presentation size={18} />;
      case 'thesis': return <GraduationCap size={18} />;
      case 'letter': return <Mail size={18} />;
      case 'blank': return <File size={18} />;
      default: return <FileText size={18} />;
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 overflow-hidden">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-well/70 backdrop-blur-md transition-opacity duration-300"
        onClick={resetAndClose}
      />

      {/* Modal Container */}
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="New project"
        className="relative w-full max-w-4xl bg-panel border border-line rounded-3xl shadow-2xl shadow-black/40 overflow-hidden flex flex-col md:flex-row"
      >

        {/* Left Aspect (Decorative Sidebar) */}
        <div className="md:w-1/3 bg-chrome p-8 text-ink flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-[-10%] right-[-10%] w-64 h-64 bg-accent/10 rounded-full blur-3xl"></div>
          <div className="absolute bottom-[-10%] left-[-10%] w-64 h-64 bg-accent/5 rounded-full blur-3xl"></div>

          <div className="relative z-10">
            <div className="w-12 h-12 rounded-2xl bg-accent flex items-center justify-center mb-6 shadow-lg shadow-accent/20">
              <Zap className="text-accent-ink" fill="currentColor" size={24} />
            </div>
            <h2 className="text-3xl font-black tracking-tight leading-tight mb-4">
              Start your next <span className="text-accent">document</span>
            </h2>
            <p className="text-muted text-sm leading-relaxed">
              Your machine does the compiling — no subscription, no upload limits, no waiting in a compile queue.
            </p>
          </div>

          <div className="relative z-10 space-y-4">
            <div className="flex items-center gap-3 text-xs font-bold text-accent tracking-widest uppercase opacity-90">
              <span className="w-8 h-[1px] bg-accent"></span>
              Why local-first
            </div>
            <div className="flex items-center gap-3 text-muted">
              <HardDrive size={16} className="text-accent" />
              <span className="text-sm">Your files stay on your disk</span>
            </div>
            <div className="flex items-center gap-3 text-muted">
              <Star size={16} className="text-accent" />
              <span className="text-sm">Free forever — no server bills</span>
            </div>
          </div>
        </div>

        {/* Right Aspect (Content Area) */}
        <div className="flex-1 bg-surface p-8 flex flex-col overflow-y-auto max-h-[90vh]">
          <div className="flex justify-end mb-4">
            <button
              onClick={resetAndClose}
              className="p-2 text-muted hover:text-ink hover:bg-sel rounded-full transition-all"
            >
              <X size={24} />
            </button>
          </div>

          {step === 'select' && (
            <div className="flex flex-col flex-1">
              <div className="mb-8">
                <h3 className="text-2xl font-bold text-ink mb-2 text-center md:text-left">Select Creation Method</h3>
                <p className="text-muted text-sm text-center md:text-left">Choose how to bring your LaTeX project to life.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {options.map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setStep(opt.id)}
                    className="group relative p-6 bg-panel border border-line rounded-2xl text-left transition-all duration-300 hover:border-accent hover:shadow-xl hover:shadow-accent/5"
                  >
                    <div className="w-14 h-14 rounded-2xl bg-accent flex items-center justify-center mb-4 transition-transform group-hover:scale-110 duration-300">
                      {opt.icon}
                    </div>
                    <h4 className="text-lg font-bold text-ink transition-colors">{opt.title}</h4>
                    <p className="text-muted text-xs mt-2 line-clamp-2 leading-relaxed">{opt.description}</p>
                    <div className="absolute bottom-6 right-6 opacity-0 translate-x-4 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300">
                      <ArrowRight size={20} className="text-accent" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 'upload' && <UploadImportStep onBack={() => setStep('select')} onImported={handleImported} />}
          {step === 'github' && <GithubImportStep onBack={() => setStep('select')} onImported={handleImported} />}
          {step === 'result' && importResult && (
            <ImportResult
              result={importResult}
              onOpen={() => { const project = importResult.data; resetAndClose(); onImported(project); }}
            />
          )}

          {step === 'blank' && (
            <div className="flex flex-col flex-1">
              <button
                onClick={() => setStep('select')}
                className="flex items-center gap-2 text-accent font-bold text-sm mb-8 hover:underline"
              >
                <Plus size={16} className="rotate-45" /> Back to options
              </button>

              <div className="mb-8">
                <h3 className="text-2xl font-bold text-ink mb-2">New Blank Project</h3>
                <p className="text-muted text-sm">Every great document starts with a single line of code.</p>
              </div>

              <div className="space-y-6 flex-1">
                <div>
                  <label className="block text-sm font-bold text-ink mb-2 uppercase tracking-wider pl-1">Project Name</label>
                  <input
                    type="text"
                    autoFocus
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleCreateBlank(); }}
                    placeholder="e.g. My Awesome Research v1"
                    className="w-full bg-panel border border-line rounded-2xl px-5 py-4 text-ink placeholder-muted font-medium outline-none focus:ring-4 focus:ring-accent/10 focus:border-accent transition-all"
                  />
                </div>

                <div>
                  <label className="block text-sm font-bold text-ink mb-3 uppercase tracking-wider pl-1">Select Template</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {TEMPLATES.map((tmpl) => (
                      <button
                        key={tmpl.id}
                        onClick={() => setSelectedTemplate(tmpl.id)}
                        className={`flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all duration-300 ${selectedTemplate === tmpl.id ? 'border-accent bg-accent text-accent-ink shadow-lg shadow-accent/20' : 'border-line bg-panel text-muted hover:border-muted'}`}
                      >
                        <div className={selectedTemplate === tmpl.id ? 'text-accent-ink' : 'text-muted'}>
                          {getTemplateIcon(tmpl.id)}
                        </div>
                        <span className="text-[11px] font-black uppercase tracking-tight">{tmpl.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block font-bold text-ink mb-2 uppercase tracking-wider pl-1 text-[10px]">Compiler</label>
                    <select
                      value={selectedCompiler}
                      onChange={(e) => setSelectedCompiler(e.target.value)}
                      className="w-full bg-panel border border-line rounded-xl px-4 py-2 text-sm font-bold text-ink outline-none focus:border-accent"
                    >
                      {COMPILERS.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                </div>

                <LocationPicker value={location} onChange={setLocation} projectName={projectName.trim() || 'New project'} />
              </div>

              <div className="mt-8 pt-6 border-t border-line flex justify-end">
                <button
                  onClick={handleCreateBlank}
                  disabled={!projectName.trim() || loading}
                  className="bg-accent text-accent-ink px-10 py-4 rounded-2xl font-black uppercase tracking-widest text-sm hover:bg-accent-hi active:scale-95 transition-all shadow-xl shadow-accent/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-3"
                >
                  {loading ? <Plus size={20} className="animate-spin" /> : <ChevronRight size={20} />}
                  {loading ? 'Creating…' : 'Create Project'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
