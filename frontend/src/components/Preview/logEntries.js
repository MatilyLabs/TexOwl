// Which compile log entries the log pane draws. A document can produce
// thousands of warnings (one per overfull box); drawing them all makes the
// pane slow to open and scroll, and nobody reads past the first few hundred.

export const MAX_LOG_ENTRIES = 300;

/**
 * At most `limit` entries of `logs`, in their order: every error keeps
 * its place (an error is never hidden behind warnings), the rest is filled
 * with warnings. Returns { entries, hidden } where hidden is how many were
 * left out.
 */
export function visibleLogEntries(logs, limit = MAX_LOG_ENTRIES) {
  const all = logs || [];
  if (all.length <= limit) return { entries: all, hidden: 0 };
  const errors = all.filter((entry) => entry.type === 'error').length;
  let others = Math.max(0, limit - errors);
  let errorsLeft = limit;
  const entries = all.filter((entry) => {
    if (entry.type === 'error') {
      if (errorsLeft === 0) return false;
      errorsLeft -= 1;
      return true;
    }
    if (others === 0) return false;
    others -= 1;
    return true;
  });
  return { entries, hidden: all.length - entries.length };
}
