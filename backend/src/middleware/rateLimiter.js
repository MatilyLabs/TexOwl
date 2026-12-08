import rateLimit from 'express-rate-limit';

/**
 * Rate limiter for the compile endpoint.
 * Max 30 compilations per minute per IP. A local app with one user only
 * needs this as a runaway guard: the compile queue already merges bursts,
 * and auto-compile while typing fast must not hit it.
 */
export const compileLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 30,
  message: { error: true, message: 'Too many compile requests in the last minute. Wait a few seconds and compile again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * General API rate limiter.
 * Max 100 requests per minute per IP.
 */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: { error: true, message: 'Too many requests in the last minute. Wait a few seconds and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});
