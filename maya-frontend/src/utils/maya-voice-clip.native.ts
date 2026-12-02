import { Platform } from 'react-native';
import { createAudioPlayer } from 'expo-audio';
import type { VoiceClipCallbacks, VoiceClipHandle } from './maya-voice-clip';

export type { VoiceClipCallbacks, VoiceClipHandle } from './maya-voice-clip';

/**
 * Native clip playback for Maya's TTS voice. HTMLAudioElement does not exist in React Native,
 * so clips (written to the app cache as files) are played with expo-audio.
 */

/**
 * Android's media player plays WebM/Opus (~10x smaller than WAV, matters on slow mobile data).
 * iOS AVPlayer does not play WebM (see docs/facts.md), so iOS gets WAV.
 */
export function preferredVoiceFormat(): 'webm' | 'wav' {
  return Platform.OS === 'android' ? 'webm' : 'wav';
}

/** If a clip never starts (bad file, no audio focus), give up instead of hanging the sentence queue. */
const START_TIMEOUT_MS = 8000;

export function playVoiceClip(uri: string, rate: number | undefined, cb: VoiceClipCallbacks): VoiceClipHandle {
  let done = false;
  let started = false;
  let player: ReturnType<typeof createAudioPlayer> | null = null;
  let sub: { remove(): void } | null = null;
  let startTimer: ReturnType<typeof setTimeout> | null = null;

  const release = () => {
    if (startTimer) {
      clearTimeout(startTimer);
      startTimer = null;
    }
    try {
      sub?.remove();
    } catch {}
    sub = null;
    try {
      player?.pause();
      player?.remove();
    } catch {}
    player = null;
  };
  const finish = (fn: () => void) => {
    if (done) return;
    done = true;
    release();
    fn();
  };

  try {
    player = createAudioPlayer({ uri });
    sub = player.addListener('playbackStatusUpdate', (status) => {
      if (done) return;
      if (status.error) {
        finish(() => cb.onError(new Error(status.error ?? 'playback error')));
        return;
      }
      if (status.playing && !started) {
        started = true;
        if (startTimer) {
          clearTimeout(startTimer);
          startTimer = null;
        }
        cb.onPlay();
      }
      if (status.didJustFinish) finish(cb.onEnd);
    });
    if (rate && rate > 0 && rate !== 1) player.setPlaybackRate(rate);
    startTimer = setTimeout(() => {
      if (!started) finish(() => cb.onError(new Error('Clip did not start playing')));
    }, START_TIMEOUT_MS);
    player.play();
  } catch (err) {
    // Deferred: the caller has not received its handle yet when this throws synchronously
    setTimeout(() => finish(() => cb.onError(err)), 0);
  }

  return {
    stop() {
      done = true;
      release();
    },
  };
}
