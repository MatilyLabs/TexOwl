import api from './api.js';

/** { configured, connected, user: {login, name, avatarUrl, htmlUrl}, persistent } */
export const getGithubStatus = (verify = false) => api.get('/github', { params: verify ? { verify: 1 } : {} }).then((r) => r.data.data);
export const startGithubSignIn = () => api.post('/github/device').then((r) => r.data.data);
export const pollGithubSignIn = (id) => api.post(`/github/device/${encodeURIComponent(id)}/poll`).then((r) => r.data.data);
export const cancelGithubSignIn = (id) => api.delete(`/github/device/${encodeURIComponent(id)}`).catch(() => {});
export const disconnectGithub = () => api.post('/github/disconnect').then((r) => r.data.data);
export const listGithubRepos = () => api.get('/github/repos').then((r) => r.data.data);

/** Projects imported from GitHub carry "Imported from github.com/owner/repo …" as description. */
export const isFromGithub = (project) => /^Imported from github\.com\//.test(project?.description || '');

/** Tell other parts of the page that the connection changed. */
export const GITHUB_CHANGED = 'texowl:github-changed';
export const announceGithubChange = (status) => window.dispatchEvent(new CustomEvent(GITHUB_CHANGED, { detail: status }));
