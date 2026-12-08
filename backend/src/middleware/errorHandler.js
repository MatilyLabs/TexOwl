import { logger } from '../utils/logger.js';

/**
 * Global Express error handler.
 * Returns consistent { error, message } JSON responses.
 *
 * Errors created with an explicit status carry a message written for the
 * user ("Choose a folder...", "Git was not found..."), so it is always
 * shown. In production, unexpected errors (no status) keep their internal
 * details out of the reply.
 */
// Machine-readable codes the page reacts to.
const PUBLIC_CODES = new Set([
  'HISTORY_UNAVAILABLE', 'NOT_UTF8', 'NOT_TEXT',
  'GITHUB_NOT_CONFIGURED', 'GITHUB_SIGNED_OUT', 'GITHUB_NOT_LINKED', 'GITHUB_OWN_REPOSITORY', 'GITHUB_REMOTE_CHANGED',
]);

export function errorHandler(err, req, res, _next) {
  logger.error(`[${req.method} ${req.path}] ${err.message}`);

  // A request body that is not valid JSON: say so, without the parser's text.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'BadRequest', message: 'The request is not valid JSON.' });
  }
  const explicit = err.status || err.statusCode;
  const status = explicit || 500;
  // A program TexOwl ran (Git, SyncTeX) failed: its message is the command
  // line with the folders of this computer, which no reply should carry.
  const internal = !explicit && (process.env.NODE_ENV === 'production' || err.cmd !== undefined);
  res.status(status).json({
    error: err.name || 'InternalError',
    message: internal ? 'Something went wrong' : err.message,
    ...(PUBLIC_CODES.has(err.code) ? { code: err.code } : {}),
  });
}
