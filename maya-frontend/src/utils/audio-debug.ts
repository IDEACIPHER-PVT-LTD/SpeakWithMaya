/**
 * Audio/caption diagnostics (JS-stall detector, track/WAV timing, caption sync logs).
 * On in dev builds; in a release build set EXPO_PUBLIC_AUDIO_DEBUG=1 at build time to measure
 * real-device performance (dev builds run JS several times slower, so their numbers are inflated).
 */
export const AUDIO_DEBUG: boolean =
  (typeof __DEV__ !== 'undefined' && __DEV__) || process.env.EXPO_PUBLIC_AUDIO_DEBUG === '1';

type CallbackStat = { count: number; totalMs: number; maxMs: number };
const stats = new Map<string, CallbackStat>();
let lastFlushMs = 0;

/**
 * Records a callback's execution time when `AUDIO_DEBUG` is enabled.
 * Logs `[CallbackSlow]` immediately if `durationMs > 50`, and flushes a `[CallbackRate]`
 * summary at most once per second.
 */
export function recordCallback(name: string, durationMs: number): void {
  if (!AUDIO_DEBUG) return;
  if (durationMs > 50) {
    console.warn(`[CallbackSlow] ${name} took ${Math.round(durationMs)}ms`);
  }
  const cur = stats.get(name);
  if (cur) {
    cur.count += 1;
    cur.totalMs += durationMs;
    if (durationMs > cur.maxMs) cur.maxMs = durationMs;
  } else {
    stats.set(name, { count: 1, totalMs: durationMs, maxMs: durationMs });
  }
  const now = Date.now();
  if (lastFlushMs === 0) {
    lastFlushMs = now;
    return;
  }
  if (now - lastFlushMs >= 1000) {
    lastFlushMs = now;
    if (stats.size > 0) {
      const parts: string[] = [];
      stats.forEach((s, key) => {
        parts.push(`${key}=${s.count}/s(${Math.round(s.totalMs)}ms,max=${Math.round(s.maxMs)}ms)`);
      });
      stats.clear();
      console.log(`[CallbackRate] ${parts.join(' ')}`);
    }
  }
}

/**
 * Wraps a synchronous callback to measure its duration when `AUDIO_DEBUG` is enabled.
 * Zero-overhead pass-through when `AUDIO_DEBUG` is false.
 */
export function traceCallback<T>(name: string, fn: () => T): T {
  if (!AUDIO_DEBUG) return fn();
  const start = Date.now();
  try {
    return fn();
  } finally {
    recordCallback(name, Date.now() - start);
  }
}

let tabPressAt = 0;
let tabPressTarget = '';

export function markTabPress(target: string): void {
  if (!AUDIO_DEBUG) return;
  tabPressAt = Date.now();
  tabPressTarget = target;
  console.log(`[TabSwitch] 👆 tap -> ${target}`);
}

export function markTabNavigated(target: string, syncMs: number): void {
  if (!AUDIO_DEBUG) return;
  console.log(`[TabSwitch] 🧭 navigate(${target}) sync took ${syncMs}ms`);
}

export function markTabFocused(name: string): void {
  if (!AUDIO_DEBUG || !tabPressAt) return;
  const sinceTap = Date.now() - tabPressAt;
  console.log(`[TabSwitch] 👀 ${name} focused +${sinceTap}ms (target=${tabPressTarget})`);
  requestAnimationFrame(() => {
    const paintedMs = Date.now() - tabPressAt;
    console.log(`[TabSwitch] 🎨 ${name} painted +${paintedMs}ms`);
    if (name === tabPressTarget) tabPressAt = 0;
  });
}
