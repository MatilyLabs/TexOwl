import { useEffect, useRef, useState } from 'react';
import api from '../../services/api.js';

/** TeX installation status (cached server-side for 5 minutes). */
export async function fetchTexStatus({ refresh = false } = {}) {
  const res = await api.get('/tex/status', { params: refresh ? { refresh: 1 } : {} });
  return res.data.data;
}

export const startTexInstall = (plan) => api.post('/tex/install', { plan, acceptLicense: true }).then((r) => r.data.data);
export const startTexFix = (action) => api.post('/tex/fix', { action }).then((r) => r.data.data);
export const resolvePackages = (files) => api.post('/tex/packages/resolve', { files }).then((r) => r.data.data);
export const startPackageInstall = (packages) => api.post('/tex/packages/install', { packages }).then((r) => r.data.data);
export const startCommonPackages = () => api.post('/tex/packages/common').then((r) => r.data.data);
export const cancelTexJob = (id) => api.post(`/tex/jobs/${id}/cancel`);

export const errorMessage = (err, fallback = 'Something went wrong.') => err?.response?.data?.message || err?.message || fallback;

/**
 * Follow a background install job until it finishes.
 * @returns the latest job snapshot, or null
 */
export function useTexJob(jobId, { onDone } = {}) {
  const [job, setJob] = useState(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!jobId) { setJob(null); return undefined; }
    let stopped = false;
    let timer = null;
    const poll = async () => {
      try {
        const res = await api.get(`/tex/jobs/${jobId}`);
        if (stopped) return;
        const next = res.data.data;
        setJob(next);
        if (next.status === 'running') {
          timer = setTimeout(poll, 1000);
        } else {
          onDoneRef.current?.(next);
        }
      } catch {
        if (!stopped) timer = setTimeout(poll, 2500);
      }
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [jobId]);

  return job;
}
