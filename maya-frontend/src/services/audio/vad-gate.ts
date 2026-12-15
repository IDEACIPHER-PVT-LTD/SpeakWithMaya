/**
 * Client-side voice activity gate shared by the web and native capture.
 *
 * It decides when the learner starts and stops speaking. Silence is counted in milliseconds (not
 * chunks), so web (80 ms chunks) and native (100 ms chunks) behave the same.
 *
 * The app only waits CLIENT_SILENCE_MS before reporting the end of a turn. The server adds the rest
 * of the learner's level-based pause (maya-backend/src/live/turn-taking.ts), so a beginner pausing
 * mid-sentence is not cut off and the timing can be tuned without an app release. The app tells the
 * server this value as `clientSilenceMs` in start_session.
 *
 * Pure TypeScript: no React Native or DOM imports, so it is unit-tested with vitest.
 */

/** Silence before the app reports the end of the learner's turn (the server adds the level's grace). */
export const CLIENT_SILENCE_MS = 900;

/** 16 kHz, 16-bit mono PCM: 32 bytes per millisecond. */
const BYTES_PER_MS = 32;

export function chunkDurationMs(chunk: ArrayBuffer): number {
  return Math.round(chunk.byteLength / BYTES_PER_MS);
}

export type NetworkQuality = 'good' | 'fair' | 'poor';

export interface VadGateCallbacks {
  onAudioData: (pcm16Chunk: ArrayBuffer) => void;
  onVolumeChange?: (volume: number) => void;
  onVoiceStart?: () => void;
  onVoiceEnd?: () => void;
  onUserSpeechDetected?: () => void;
  isOutputPlaying?: () => boolean;
}

export interface VadGateOptions {
  callbacks: VadGateCallbacks;
  /** Audio kept from just before speech starts, so first syllables are not clipped. */
  preRollMs: number;
  /** Threshold multiplier over the noise floor on a good network (web 2.2, native 2.15). */
  goodMultiplier: number;
  silenceMs?: number;
  /** Called with a short reason when the gate starts or ends a turn (for debugging). */
  log?: (message: string) => void;
}

export interface VadGate {
  process(chunk: ArrayBuffer): void;
  setNetworkQuality(quality: NetworkQuality): void;
  setPassthrough(enabled: boolean): void;
}

export function computeRms(chunk: ArrayBuffer): number {
  const int16 = new Int16Array(chunk);
  if (int16.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < int16.length; i++) {
    const norm = int16[i] / 32768.0;
    sumSquares += norm * norm;
  }
  return Math.sqrt(sumSquares / int16.length);
}

export function createVadGate(options: VadGateOptions): VadGate {
  const { callbacks, preRollMs, goodMultiplier, log } = options;
  const silenceMs = options.silenceMs ?? CLIENT_SILENCE_MS;

  let networkQuality: NetworkQuality = 'good';
  let passthrough = false;
  let noiseFloor = 0.01;
  let isSpeaking = false;
  let silenceRemainingMs = 0;
  let candidateChunks: ArrayBuffer[] = [];
  let candidateMaxRms = 0;
  const preRoll: ArrayBuffer[] = [];
  let preRollTotalMs = 0;
  let lastThrottledLogAt = 0;

  const clearPreRoll = () => {
    preRoll.length = 0;
    preRollTotalMs = 0;
  };

  const pushPreRoll = (chunk: ArrayBuffer, ms: number) => {
    preRoll.push(chunk);
    preRollTotalMs += ms;
    while (preRoll.length > 1 && preRollTotalMs > preRollMs) {
      const dropped = preRoll.shift();
      if (dropped) preRollTotalMs -= chunkDurationMs(dropped);
    }
  };

  const process = (chunk: ArrayBuffer) => {
    if (!chunk || chunk.byteLength === 0) return;

    // Maya speaking, cooldown or room echo decaying: never treat that as the learner,
    // and never let speaker echo raise the adaptive noise floor.
    if (callbacks.isOutputPlaying?.()) {
      const now = Date.now();
      if (log && now - lastThrottledLogAt >= 1000) {
        lastThrottledLogAt = now;
        log('dropped: isOutputPlaying=true');
      }
      const wasSpeaking = isSpeaking;
      if (isSpeaking) {
        isSpeaking = false;
        silenceRemainingMs = 0;
        clearPreRoll();
      }
      candidateChunks = [];
      candidateMaxRms = 0;
      callbacks.onVolumeChange?.(0);
      if (wasSpeaking) callbacks.onVoiceEnd?.();
      return;
    }

    const ms = chunkDurationMs(chunk);
    const rms = computeRms(chunk);

    // Adaptive noise floor: follows a quiet room, and creeps up slowly for steady fan/traffic noise
    if (rms < 0.016) {
      noiseFloor = noiseFloor * 0.95 + rms * 0.05;
    } else if (!isSpeaking && rms < 0.045) {
      noiseFloor = Math.min(0.032, noiseFloor * 0.985 + rms * 0.015);
    }

    // Conversational voice mapped to 0..1 for the UI glow (noise gate below the floor)
    const volume = rms < noiseFloor ? 0 : Math.min(1, Math.max(0, (rms - noiseFloor) * 7.5));
    callbacks.onVolumeChange?.(volume);

    if (passthrough) {
      callbacks.onAudioData(chunk);
      return;
    }

    const multiplier = networkQuality === 'poor' ? 2.6 : goodMultiplier;
    const minThreshold = networkQuality === 'poor' ? 0.032 : 0.024;
    const speechThreshold = Math.max(minThreshold, noiseFloor * multiplier);

    // Throttled telemetry (max once per second) to diagnose iOS gate / RMS / threshold issues
    const now = Date.now();
    if (log && now - lastThrottledLogAt >= 1000) {
      lastThrottledLogAt = now;
      log(
        `rms=${rms.toFixed(4)} noiseFloor=${noiseFloor.toFixed(4)} speechThreshold=${speechThreshold.toFixed(4)} isSpeaking=${isSpeaking}`,
      );
    }

    if (rms >= speechThreshold) {
      if (!isSpeaking) {
        candidateChunks.push(chunk);
        if (rms > candidateMaxRms) candidateMaxRms = rms;
        // Start a turn on 2 sustained chunks, or 1 clearly spoken chunk (RMS >= 0.050)
        if (candidateChunks.length >= 2 || candidateMaxRms >= 0.05) {
          isSpeaking = true;
          log?.(`voice start (RMS=${candidateMaxRms.toFixed(3)})`);
          callbacks.onVoiceStart?.();
          callbacks.onUserSpeechDetected?.();
          for (const pre of preRoll) callbacks.onAudioData(pre);
          clearPreRoll();
          for (const cand of candidateChunks) callbacks.onAudioData(cand);
          candidateChunks = [];
          candidateMaxRms = 0;
          silenceRemainingMs = silenceMs;
        }
      } else {
        silenceRemainingMs = silenceMs;
        callbacks.onAudioData(chunk);
      }
      return;
    }

    if (isSpeaking && silenceRemainingMs > 0) {
      // Pause between words: keep sending so the turn stays one piece
      silenceRemainingMs -= ms;
      callbacks.onAudioData(chunk);
      if (silenceRemainingMs > 0) return;
    }

    // Transient spike (breath, click) that never became speech
    candidateChunks = [];
    candidateMaxRms = 0;

    if (isSpeaking) {
      isSpeaking = false;
      log?.(`voice end after ${silenceMs}ms silence`);
      callbacks.onVoiceEnd?.();
      return;
    }

    pushPreRoll(chunk, ms);
  };

  return {
    process,
    setNetworkQuality(quality: NetworkQuality) {
      networkQuality = quality;
    },
    setPassthrough(enabled: boolean) {
      passthrough = enabled;
    },
  };
}
