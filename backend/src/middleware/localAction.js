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

/** Apply requireLocalAction to every non-GET request of a router. */
export function guardWrites(req, res, next) {
  return req.method === 'GET' || req.method === 'HEAD' ? next() : requireLocalAction(req, res, next);
}
