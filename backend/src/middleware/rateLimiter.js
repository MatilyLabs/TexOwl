import rateLimit from 'express-rate-limit';

/**
 * Rate limiter for the compile endpoint.
 * Max 10 compilations per minute per IP.
 */
export const compileLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 10,
  message: { error: 'Too many compilation requests. Please wait a moment.' },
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
  standardHeaders: true,
  legacyHeaders: false,
});
