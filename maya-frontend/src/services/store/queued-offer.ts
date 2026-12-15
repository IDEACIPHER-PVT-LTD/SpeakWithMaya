/**
 * A popup reason to show once, a little later (e.g. the Premium offer on the call-complete
 * screen). It expires after `ttlMs`, so a queued offer never turns up on a much later screen.
 */
export function createQueuedOffer<R>(ttlMs: number, now: () => number = Date.now) {
  let queued: { reason: R; at: number } | null = null;
  return {
    set(reason: R) {
      queued = { reason, at: now() };
    },
    /** The queued reason if it is still fresh; clears it either way. */
    take(): R | null {
      const q = queued;
      queued = null;
      return q && now() - q.at <= ttlMs ? q.reason : null;
    },
    clear() {
      queued = null;
    },
  };
}
