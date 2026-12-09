/**
 * Single-flight polling for the live dashboard.
 *
 * The panel must show fresh samples, but samples must never stack: the next round
 * is scheduled only after the previous one settles, and a slow round trip (SSH to
 * a busy Spark, a lossy link) stretches the next gap instead of queueing another
 * request behind it. Overlapping samples were how a slow host turned into a wall
 * of pending requests and a window that stopped responding.
 */
const later = (fn, ms) => (typeof window !== 'undefined' && typeof window.setTimeout === 'function' ? window.setTimeout(fn, ms) : setTimeout(fn, ms));
const cancel = (id) => (typeof window !== 'undefined' && typeof window.clearTimeout === 'function' ? window.clearTimeout(id) : clearTimeout(id));
const pageHidden = () => typeof document !== 'undefined' && document.hidden === true;
/** A pending sample must not be the only thing keeping a Node process alive. */
const bg = (id) => {
  if (id && typeof id.unref === 'function') id.unref();
  return id;
};

/** Start the chain; the returned function stops it and drops any pending round. */
export function pollDashboard({ load, everyMs = 2000, slowMs = 1500, maxMs = 30000, hidden = pageHidden }) {
  let stopped = false;
  let timer = null;
  let gap = everyMs;
  const tick = async () => {
    if (stopped) return;
    if (!hidden()) {
      const started = Date.now();
      try {
        await load();
      } catch {
        /* the action already recorded the failure in the store */
      }
      const took = Date.now() - started;
      gap = took > slowMs ? Math.min(maxMs, Math.max(everyMs, took * 3)) : everyMs;
    }
    if (!stopped) timer = bg(later(tick, gap));
  };
  timer = bg(later(tick, 0));
  return () => {
    stopped = true;
    if (timer) cancel(timer);
  };
}
