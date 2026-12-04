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
export function errorHandler(err, req, res, _next) {
  logger.error(`[${req.method} ${req.path}] ${err.message}`);

  const explicit = err.status || err.statusCode;
  const status = explicit || 500;
  res.status(status).json({
    error: err.name || 'InternalError',
    message: process.env.NODE_ENV === 'production' && !explicit ? 'Something went wrong' : err.message,
    ...(err.code === 'HISTORY_UNAVAILABLE' ? { code: err.code } : {}),
  });
}
