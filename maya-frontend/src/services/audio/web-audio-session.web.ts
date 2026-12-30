/**
 * One Web Audio context for the whole visit, shared by Maya's voice and the microphone.
 *
 * iPhone Safari only lets a page start audio during a tap. The player and the mic used to
 * each create their own context later on (after the "Connecting..." wait, and again on every
 * reconnect), so iOS could keep it muted: Maya's text arrived but her voice did not, and the
 * call sat in "speaking". Old contexts were also never closed, and iOS limits how many a page
 * may hold.
 *
 * Now the context is created and started inside the tap that starts a call
 * (primeAudioFromGesture), kept for every later call, connect wait and reconnect, and restarted
 * when iOS interrupts it (phone call, notification, app switch). After a page refresh there has
 * been no tap, so iOS refuses sound: isAudioRunning() reports it and the call screen asks for
 * one tap.
 */

type RunningListener = (running: boolean) => void;

let ctx: AudioContext | null = null;
const workletModules = new Map<string, Promise<void>>();
const listeners = new Set<RunningListener>();
let globalHandlersInstalled = false;

function createContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtxClass) return null;
  const created: AudioContext = new AudioCtxClass();
  created.onstatechange = () => {
    const running = created.state === 'running';
    listeners.forEach((l) => l(running));
    // iOS moves to 'interrupted' (or 'suspended') on a phone call or app switch; try to come
    // back on our own. Browsers that need a tap reject this, and the tap handler retries.
    if (!running && created.state !== 'closed') tryResume();
  };
  return created;
}

/** The shared context (created on first use). Never closed by the player or the mic. */
export function getSharedAudioContext(): AudioContext | null {
  if (!ctx || ctx.state === 'closed') {
    ctx = createContext();
    workletModules.clear();
  }
  installGlobalHandlers();
  return ctx;
}

/** Plays one silent sample: on iOS, sound produced inside a tap is what unlocks the context. */
function playSilentSample(c: AudioContext) {
  try {
    const buffer = c.createBuffer(1, 1, c.sampleRate);
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.connect(c.destination);
    source.start(0);
  } catch {}
}

function tryResume() {
  if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  ctx.resume().catch(() => {});
}

/**
 * Call synchronously inside the tap that starts a call (before any await or navigation), so
 * iOS treats the audio as started by the user. Safe to call on every tap.
 */
export function primeAudioFromGesture(): void {
  const c = getSharedAudioContext();
  if (!c) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  playSilentSample(c);
}

/** True when the browser is actually playing audio (false while iOS blocks or interrupts it). */
export function isAudioRunning(): boolean {
  return !!ctx && ctx.state === 'running';
}

/** Current AudioContext state string for session diagnostics ('uninitialized' if not created yet). */
export function getAudioContextState(): string {
  return ctx ? ctx.state : 'uninitialized';
}

/** Tries to start audio; returns whether it is running. Call it from a tap handler when blocked. */
export async function resumeAudio(): Promise<boolean> {
  const c = getSharedAudioContext();
  if (!c) return false;
  if (c.state === 'running') return true;
  playSilentSample(c);
  try {
    // resume() can stay pending forever when the browser refuses it; don't wait on that.
    await Promise.race([c.resume(), new Promise((r) => setTimeout(r, 1000))]);
  } catch {}
  // Read the state again after the await (TypeScript narrowed it to "not running" above).
  return (c.state as AudioContextState) === 'running';
}

/** Notified whenever audio starts or stops running. Returns an unsubscribe function. */
export function onAudioRunningChange(listener: RunningListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Loads an AudioWorklet module once per context (registering the same processor twice throws). */
export function ensureWorkletModule(c: AudioContext, url: string): Promise<void> {
  let pending = workletModules.get(url);
  if (!pending) {
    pending = c.audioWorklet.addModule(url).catch((err) => {
      workletModules.delete(url); // allow a retry
      throw err;
    });
    workletModules.set(url, pending);
  }
  return pending;
}

/** Any tap or key press restarts blocked audio; coming back to the tab retries after iOS interruptions. */
function installGlobalHandlers() {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;
  const onGesture = () => {
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      ctx.resume().catch(() => {});
      playSilentSample(ctx);
    }
  };
  // touchend (not touchstart) is what iOS counts as a user activation for audio
  for (const type of ['touchend', 'click', 'pointerup', 'keydown']) {
    window.addEventListener(type, onGesture, { passive: true, capture: true });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', tryResume);
  }
  window.addEventListener('focus', tryResume);
  window.addEventListener('pageshow', tryResume);
}
