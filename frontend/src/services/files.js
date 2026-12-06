// Helpers shared by everything that reads or writes project files.

/**
 * A project-relative path as a URL path: every segment encoded, slashes
 * kept. Names with "#", "%", "?" and the like then reach the server intact.
 */
export const filePathUrl = (filePath) => String(filePath)
  .split('/')
  .map((segment) => encodeURIComponent(segment))
  .join('/');

/** URL of a file in a project, relative to the API base. */
export const projectFileUrl = (projectId, filePath) => `/projects/${projectId}/files/${filePathUrl(filePath)}`;

/** One id per editor window, so the server can tell its own saves apart. */
export const editorClientId = (typeof crypto !== 'undefined' && crypto.randomUUID)
  ? crypto.randomUUID()
  : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
