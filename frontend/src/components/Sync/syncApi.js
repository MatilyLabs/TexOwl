import api from '../../services/api.js';

export const getSyncOverview = () => api.get('/sync').then((r) => r.data.data);
export const saveSyncSettings = (settings) => api.post('/sync/settings', settings).then((r) => r.data.data);
export const disconnectSync = () => api.post('/sync/disconnect').then((r) => r.data.data);
export const syncAll = () => api.post('/sync/all').then((r) => r.data.data);
export const getProjectSync = (id) => api.get(`/sync/projects/${id}`).then((r) => r.data.data);
export const syncProjectNow = (id, body = {}) => api.post(`/sync/projects/${id}`, body).then((r) => r.data.data);
export const resolveSyncChanges = (id, paths, action) => api.post(`/sync/projects/${id}/resolve`, { paths, action }).then((r) => r.data.data);
export const openSyncFolder = (id) => api.post(`/sync/projects/${id}/open`).then((r) => r.data.data);

export const errorMessage = (err, fallback = 'Something went wrong.') => err?.response?.data?.message || err?.message || fallback;

/** "just now", "4 min ago", "2 h ago", "3 days ago" */
export function timeAgo(iso) {
  if (!iso) return 'never';
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86400);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** "OneDrive", "Dropbox", … or "your folder" for a folder of the user's choosing. */
export const providerLabel = (provider) => (!provider || provider.id === 'folder' ? 'your folder' : provider.name);

/** Subtle provider tint for badges (brand-adjacent, not logos). */
export const PROVIDER_TINT = {
  onedrive: '#2F8BE6',
  'onedrive-business': '#2F8BE6',
  gdrive: '#34A853',
  dropbox: '#3D7BFF',
  'dropbox-business': '#3D7BFF',
  box: '#2E7DE1',
  icloud: '#5AA0F2',
  local: 'rgb(var(--muted))',
  folder: 'rgb(var(--muted))',
};
