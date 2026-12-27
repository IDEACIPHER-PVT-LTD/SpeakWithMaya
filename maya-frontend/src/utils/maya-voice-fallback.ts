/**
 * Maya Voice Synthesis (Backend Piper Neural TTS Engine)
 *
 * Uses the self-hosted Piper TTS running on the NestJS backend, so every platform hears
 * the same voice (no browser speech synthesis).
 *
 * - Text is split into sentences; each sentence is its own clip, so the first one plays
 *   while the next is still being generated, with a natural pause at each full stop.
 * - Clips come as WebM/Opus (~10x smaller than WAV) when the browser can play it, WAV
 *   otherwise (iOS Safari < 17.4).
 * - In-memory blob URL cache for instant replays; concurrent requests are shared.
 */

import { getBackendBaseUrl } from '@/hooks/useLiveCall';
import { getAuthHeaders } from '@/services/supabase';
import { splitSpeechSentences, pauseAfterSentenceMs } from '@/utils/speech-sentences';
import { writeCacheAudioFileBase64 } from '@/utils/cache-audio-file';
import { playVoiceClip, preferredVoiceFormat, type VoiceClipHandle } from '@/utils/maya-voice-clip';

type SpeakOptions = {
  rate?: number;
  pitch?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
};

let activeClip: VoiceClipHandle | null = null;
let activeOnEndCallback: (() => void) | null = null;
let activePauseTimer: ReturnType<typeof setTimeout> | null = null;
let currentSpeechRequestId = 0;
const audioBlobCache = new Map<string, string>();
const inFlightVoice = new Map<string, Promise<string>>();

/**
 * Kept as a no-op for compatibility with onboarding screen pre-warming hooks.
 */
export function warmUpSpeechVoices(): void {}

export function getBestCallirrhoeVoice(): null {
  return null;
}

/**
 * Fetches (or reuses) the backend Piper clip for one sentence and returns a blob: URL.
 * Concurrent callers share one request, so a prefetch started on the analyzing screen is
 * picked up by the feedback screen. Never aborted: a stopped clip is still cached.
 */
function fetchMayaVoiceUrl(text: string): Promise<string> {
  const cached = audioBlobCache.get(text);
  if (cached) return Promise.resolve(cached);
  const pending = inFlightVoice.get(text);
  if (pending) return pending;

  const task = (async () => {
    const res = await fetch(`${getBackendBaseUrl()}/v1/sessions/tts`, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify({ text, voice: 'Amy', format: preferredVoiceFormat() }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data?.audioBase64) throw new Error('Empty audioBase64 from backend');

    // blob: URL on web; file in the app cache on Android/iOS (RN cannot build Blobs from bytes),
    // decoded natively there so no per-byte loop runs on the JS thread
    const extension = String(data.mimeType || '').includes('webm') ? 'webm' : 'wav';
    const clipUrl = writeCacheAudioFileBase64(data.audioBase64, 'tts', extension);
    if (!clipUrl) throw new Error('Could not store voice clip');
    audioBlobCache.set(text, clipUrl);
    return clipUrl;
  })().finally(() => {
    inFlightVoice.delete(text);
  });

  inFlightVoice.set(text, task);
  return task;
}

function detachActiveAudio() {
  if (!activeClip) return;
  const clip = activeClip;
  activeClip = null;
  clip.stop();
}

/** Plays one clip; resolves when it ends, rejects on a playback error. */
function playClip(clipUrl: string, requestId: number, rate: number | undefined, onPlay?: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (requestId !== currentSpeechRequestId) return resolve();
    detachActiveAudio();
    const clip: VoiceClipHandle = playVoiceClip(clipUrl, rate, {
      onPlay: () => {
        if (requestId !== currentSpeechRequestId) {
          clip.stop();
          return resolve();
        }
        onPlay?.();
      },
      onEnd: () => {
        if (activeClip === clip) activeClip = null;
        resolve();
      },
      onError: (err) => {
        if (activeClip === clip) activeClip = null;
        reject(err);
      },
    });
    activeClip = clip;
  });
}

function wait(ms: number, requestId: number): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || requestId !== currentSpeechRequestId) return resolve();
    activePauseTimer = setTimeout(() => {
      activePauseTimer = null;
      resolve();
    }, ms);
  });
}

/**
 * Main entrance: speaks `text` with the backend Piper voice, sentence by sentence.
 * onStart fires when the first sentence starts, onEnd after the last one (or when stopped).
 */
export function speakAsCallirrhoe(text: string, options?: SpeakOptions): boolean {
  // Cancel any previous playback first
  stopMayaVoiceFallback();

  const sentences = splitSpeechSentences(text);
  if (sentences.length === 0) {
    options?.onEnd?.();
    return true;
  }
  if (typeof window === 'undefined') return false;

  const requestId = ++currentSpeechRequestId;
  const onEnd = options?.onEnd;
  activeOnEndCallback = onEnd || null;

  // Request every sentence now, in order: the server generates them in arrival order,
  // so sentence 2 is being made while sentence 1 plays.
  const urls = sentences.map((s) => fetchMayaVoiceUrl(s));
  urls.forEach((u) => u.catch(() => undefined));

  void (async () => {
    let started = false;
    try {
      for (let i = 0; i < sentences.length; i++) {
        const url = await urls[i];
        if (requestId !== currentSpeechRequestId) return;
        await playClip(url, requestId, options?.rate, () => {
          if (!started) {
            started = true;
            options?.onStart?.();
          }
        });
        if (requestId !== currentSpeechRequestId) return;
        if (i < sentences.length - 1) await wait(pauseAfterSentenceMs(sentences[i]), requestId);
      }
      if (requestId !== currentSpeechRequestId) return;
      if (activeOnEndCallback === onEnd) activeOnEndCallback = null;
      onEnd?.();
    } catch (err) {
      if (requestId !== currentSpeechRequestId) return;
      if (activeOnEndCallback === onEnd) activeOnEndCallback = null;
      console.warn('[MayaVoice] Backend TTS playback failed:', err);
      options?.onError?.(err);
    }
  })();

  return true;
}

/** True when `text` can play immediately (every sentence already downloaded). */
export function isMayaVoiceCached(text: string): boolean {
  const sentences = splitSpeechSentences(text);
  return sentences.length > 0 && sentences.every((s) => audioBlobCache.has(s));
}

/**
 * Downloads clips ahead of time so they play instantly later. Sentences are requested in
 * play order, at most two at a time, so the server (which generates one clip at a time)
 * finishes the first one first instead of being flooded. Resolves when all are cached or
 * `timeoutMs` elapses (never rejects); requests keep running after a timeout.
 */
export function prefetchMayaVoice(texts: string[], timeoutMs = 20000): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  const queue = [...new Set(texts.flatMap((t) => splitSpeechSentences(t)))].filter((s) => !audioBlobCache.has(s));
  if (queue.length === 0) return Promise.resolve();
  let next = 0;
  const lane = async () => {
    while (next < queue.length) {
      const s = queue[next++];
      await fetchMayaVoiceUrl(s).catch(() => undefined);
    }
  };
  const all = Promise.all([lane(), lane()]).then(() => undefined);
  return Promise.race([all, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}

export function stopMayaVoiceFallback(): void {
  currentSpeechRequestId++;

  if (activePauseTimer) {
    clearTimeout(activePauseTimer);
    activePauseTimer = null;
  }
  detachActiveAudio();

  if (activeOnEndCallback) {
    const cb = activeOnEndCallback;
    activeOnEndCallback = null;
    try {
      cb();
    } catch {}
  }
}
