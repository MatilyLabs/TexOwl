import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, X, XCircle } from 'lucide-react';
import api from '../../services/api.js';

export const SETUP_SEEN_KEY = 'texowl-setup-seen';

/**
 * Dashboard banner. On the very first launch it opens the TeX setup page;
 * afterwards it only appears when the installation needs attention.
 */
export default function SetupGuide() {
  const navigate = useNavigate();
  const [report, setReport] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let seen = true;
    try { seen = localStorage.getItem(SETUP_SEEN_KEY) === '1'; } catch { /* ignore */ }
    if (!seen) {
      navigate('/app/setup', { replace: true });
      return;
    }
    let cached = null;
    try { cached = sessionStorage.getItem('texowl-doctor'); } catch { /* ignore */ }
    if (cached) {
      try { setReport(JSON.parse(cached)); return; } catch { /* refetch */ }
    }
    api.get('/tex/status')
      .then((res) => {
        setReport(res.data.data);
        try { sessionStorage.setItem('texowl-doctor', JSON.stringify(res.data.data)); } catch { /* ignore */ }
      })
      .catch(() => { /* backend down: compiles will say so */ });
  }, [navigate]);

  if (!report || report.status === 'ready' || report.ready || dismissed) return null;
  const missing = report.status === 'missing' || !report.distribution;

  return (
    <div className={`flex items-center gap-3 border text-ink rounded-xl px-4 py-3 mb-6 ${missing ? 'bg-danger/10 border-danger/40' : 'bg-warn/10 border-warn/40'}`}>
      {missing
        ? <XCircle size={18} className="text-danger flex-shrink-0" />
        : <AlertTriangle size={18} className="text-warn flex-shrink-0" />}
      <div className="flex-1 text-sm">
        <span className="font-bold">{missing ? 'TeX is not installed.' : 'Your TeX installation needs attention.'}</span>{' '}
        <span className="text-muted">{missing ? 'Documents cannot compile until it is.' : 'Some documents may not compile until this is fixed.'}</span>
      </div>
      <button onClick={() => navigate('/app/setup')} className="text-sm font-bold text-accent hover:underline flex-shrink-0">
        Open TeX setup
      </button>
      <button onClick={() => setDismissed(true)} title="Dismiss" className="text-muted hover:text-ink flex-shrink-0">
        <X size={16} />
      </button>
    </div>
  );
}
