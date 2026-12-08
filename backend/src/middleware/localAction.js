/**
 * Guard for routes that act on the user's computer (installing software,
 * writing to folders outside TexOwl's data directory, opening a file manager).
 *
 * The request must carry the X-TexOwl header: a page on another site cannot
 * add a custom header without a CORS preflight, which the server refuses.
 * When the browser sends an Origin, it must be a local one. Plain HTML form
 * posts (which express.urlencoded would otherwise accept) are rejected.
 */
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export function requireLocalAction(req, res, next) {
  const origin = req.get('origin');
  if (req.get('x-texowl') !== '1' || (origin && !LOCAL_ORIGIN.test(origin))) {
    return res.status(403).json({ error: true, message: 'This action is only available from TexOwl itself.' });
  }
  next();
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOOPBACK_BIND = new Set([undefined, '', '127.0.0.1', 'localhost', '::1']);

/**
 * True when a request was addressed to this computer by a local name.
 *
 * DNS rebinding: a page on attacker.example can point its own name at
 * 127.0.0.1 and then call this server as a same-origin page, so neither the
 * Origin check nor CORS sees anything foreign. The Host header still says
 * attacker.example. Only checked when the server listens on loopback (the
 * desktop app); HOST=0.0.0.0 self-hosting on a network is left alone.
 */
export function isLocalHostHeader(host) {
  if (!LOOPBACK_BIND.has(process.env.HOST)) return true;
  return LOCAL_HOST.test(host || '');
}

export function requireLocalHost(req, res, next) {
  if (isLocalHostHeader(req.get('host'))) return next();
  return res.status(403).json({ error: true, message: 'TexOwl only answers requests addressed to this computer.' });
}

/** Apply requireLocalAction to every non-GET request of a router. */
export function guardWrites(req, res, next) {
  return req.method === 'GET' || req.method === 'HEAD' ? next() : requireLocalAction(req, res, next);
}
