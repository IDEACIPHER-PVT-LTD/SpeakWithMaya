/**
 * Web clip playback for Maya's TTS voice (HTMLAudioElement). See maya-voice-clip.native.ts.
 */
export type VoiceClipCallbacks = {
  onPlay: () => void;
  onEnd: () => void;
  onError: (err: unknown) => void;
};

export interface VoiceClipHandle {
  stop(): void;
}

let cachedFormat: 'webm' | 'wav' | null = null;

/** WebM/Opus (~10x smaller) when this browser can play it, else WAV (iOS Safari < 17.4). */
export function preferredVoiceFormat(): 'webm' | 'wav' {
  if (cachedFormat) return cachedFormat;
  let format: 'webm' | 'wav' = 'wav';
  try {
    if (typeof document !== 'undefined') {
      const probe = document.createElement('audio');
      if (probe.canPlayType?.('audio/webm; codecs="opus"')) format = 'webm';
    }
  } catch {
    /* keep WAV */
  }
  cachedFormat = format;
  return format;
}

export function playVoiceClip(uri: string, rate: number | undefined, cb: VoiceClipCallbacks): VoiceClipHandle {
  const audio = new Audio(uri);
  let done = false;
  const finish = (fn: () => void) => {
    if (done) return;
    done = true;
    fn();
  };
  if (rate && rate > 0) audio.playbackRate = rate;
  audio.onplay = () => cb.onPlay();
  audio.onended = () => finish(cb.onEnd);
  audio.onerror = (e) => finish(() => cb.onError(e));
  const p = audio.play();
  if (p !== undefined) p.catch((err) => finish(() => cb.onError(err)));

  return {
    stop() {
      done = true;
      try {
        audio.onplay = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.currentTime = 0;
      } catch {}
    },
  };
}
