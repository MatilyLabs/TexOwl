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

/* Pushing a project to a repository (always on the user's click). */
const publishUrl = (projectId, rest = '') => `/projects/${encodeURIComponent(projectId)}/github${rest}`;
/** { configured, connected, user, ownRepository, link: {repo, branch, private, url, pushedAt}, changed, limits } */
export const getGithubPublishState = (projectId) => api.get(publishUrl(projectId)).then((r) => r.data.data);
export const linkGithubRepo = (projectId, repo) => api.post(publishUrl(projectId, '/link'), { repo }).then((r) => r.data.data.link);
export const createGithubRepo = (projectId, create) => api.post(publishUrl(projectId, '/link'), { create }).then((r) => r.data.data.link);
export const unlinkGithubRepo = (projectId) => api.delete(publishUrl(projectId, '/link')).then((r) => r.data.data);
/** { files, bytes, skipped: [{path, bytes, reason}], large: [{path, bytes}] } */
export const previewGithubPush = (projectId) => api.get(publishUrl(projectId, '/preview')).then((r) => r.data.data);
export const pushToGithub = (projectId, { message = '', replaceRemote = false } = {}) => api
  .post(publishUrl(projectId, '/push'), { message, replaceRemote }).then((r) => r.data.data);

/** A repository name GitHub accepts, made from a project's name. */
export function repositoryNameFor(projectName) {
  const name = String(projectName || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100);
  return name || 'texowl-project';
}

/** Ask the editor to open the "Push to GitHub" window of the open project. */
export const GITHUB_PUSH_EVENT = 'texowl:github-push';
