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
const PUBLIC_CODES = new Set(['HISTORY_UNAVAILABLE', 'GITHUB_NOT_CONFIGURED', 'GITHUB_SIGNED_OUT']);

export function errorHandler(err, req, res, _next) {
  logger.error(`[${req.method} ${req.path}] ${err.message}`);

  // A request body that is not valid JSON: say so, without the parser's text.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'BadRequest', message: 'The request is not valid JSON.' });
  }
  const explicit = err.status || err.statusCode;
  const status = explicit || 500;
  res.status(status).json({
    error: err.name || 'InternalError',
    message: process.env.NODE_ENV === 'production' && !explicit ? 'Something went wrong' : err.message,
    ...(PUBLIC_CODES.has(err.code) ? { code: err.code } : {}),
  });
}
