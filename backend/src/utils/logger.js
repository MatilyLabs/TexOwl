/**
 * Simple logger utility.
 * In production, this could be replaced with winston or pino.
 */
const timestamp = () => new Date().toISOString().slice(11, 19);

export const logger = {
  info: (...args) => console.log(`[${timestamp()}] INFO:`, ...args),
  warn: (...args) => console.warn(`[${timestamp()}] WARN:`, ...args),
  error: (...args) => console.error(`[${timestamp()}] ERROR:`, ...args),
  debug: (...args) => {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[${timestamp()}] DEBUG:`, ...args);
    }
  },
};
