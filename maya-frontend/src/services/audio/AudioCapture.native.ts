import {
  AudioModule,
  setAudioModeAsync,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import { IAudioCapture, AudioCaptureCallbacks } from './AudioCapture';
import { getLogTimestamp } from '@/utils/time';
import { traceCallback } from '@/utils/audio-debug';

// Global singleton tracking to prevent duplicate concurrent audio streams across fast-refresh/reconnects
let activeGlobalStream: any = null;
let activeGlobalBufferSub: any = null;
let activeGlobalStatusSub: any = null;

export class NativeAudioCapture implements IAudioCapture {
  private stream: any = null;
  private bufferSub: any = null;
  private statusSub: any = null;
  private isRec: boolean = false;
  private callbacks: AudioCaptureCallbacks | null = null;
  private networkQuality: 'good' | 'fair' | 'poor' = 'good';

  async start(callbacks: AudioCaptureCallbacks): Promise<void> {
    if (this.isRec) return;
    this.callbacks = callbacks;

    // Aggressively clean up any lingering native stream across the process
    if (activeGlobalBufferSub) {
      try { activeGlobalBufferSub.remove(); } catch {}
      activeGlobalBufferSub = null;
    }
    if (activeGlobalStatusSub) {
      try { activeGlobalStatusSub.remove(); } catch {}
      activeGlobalStatusSub = null;
    }
    if (activeGlobalStream) {
      try { activeGlobalStream.stop(); } catch {}
      activeGlobalStream = null;
    }

    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        throw new Error('Microphone permission was not granted');
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        interruptionMode: 'duckOthers',
      });

      // Native real-time PCM microphone streaming (16kHz, 16-bit mono)
      const stream = new AudioModule.AudioStream({
        sampleRate: 16000,
        channels: 1,
        encoding: 'int16',
      });

      let nativeChunkCount = 0;
      let noiseFloor = 0.010;
      let isSpeaking = false;
      let candidateChunks: ArrayBuffer[] = [];
      let candidateMaxRms = 0;
      let hangoverRemaining = 0;
      const preRollBuffer: ArrayBuffer[] = [];
      const HANGOVER_CHUNKS = 6; // ~600ms snappy silence cutoff while keeping native pre-roll intact

      this.bufferSub = stream.addListener('audioStreamBuffer', (event: any) =>
        traceCallback('capture.audioBuffer', () => {
          if (!this.isRec) return;
          const pcmData = event?.data as ArrayBuffer;
          if (!pcmData || pcmData.byteLength === 0) return;

          nativeChunkCount++;

          // CRITICAL: Copy the NativeArrayBuffer into a regular JS ArrayBuffer immediately.
          const copy = new ArrayBuffer(pcmData.byteLength);
          new Uint8Array(copy).set(new Uint8Array(pcmData));

          // 1. Calculate real-time RMS voice volume
          let rms = 0;
          try {
            const int16 = new Int16Array(copy);
            let sumSquares = 0;
            for (let i = 0; i < int16.length; i++) {
              const norm = int16[i] / 32768.0;
              sumSquares += norm * norm;
            }
            rms = Math.sqrt(sumSquares / int16.length);

            // Update adaptive noise floor during quiet room / idle ambiance (matches Web adaptation)
            if (rms < 0.016) {
              noiseFloor = noiseFloor * 0.95 + rms * 0.05;
            } else if (!isSpeaking && rms < 0.045) {
              noiseFloor = Math.min(0.032, noiseFloor * 0.985 + rms * 0.015);
            }

            // Check if phone speaker is outputting AI audio or cooldown/room echo is decaying
            if (this.callbacks?.isOutputPlaying?.()) {
              const wasSpeaking = isSpeaking;
              if (isSpeaking) {
                isSpeaking = false;
                hangoverRemaining = 0;
                preRollBuffer.length = 0;
              }
              candidateChunks = [];
              candidateMaxRms = 0;
              this.callbacks?.onVolumeChange?.(0);
              if (wasSpeaking) {
                this.callbacks?.onVoiceEnd?.();
              }
              return;
            }

            // Map conversational speech smoothly to [0, 1] for UI glow
            const volume = rms < noiseFloor ? 0 : Math.min(1, Math.max(0, (rms - noiseFloor) * 7.5));
            this.callbacks?.onVolumeChange?.(volume);
          } catch {}

          // 2. Client-Side VAD & Silence Gate (adapts to network quality and matches Web onset debounce)
          const multiplier = this.networkQuality === 'poor' ? 2.6 : 2.15;
          const minThreshold = this.networkQuality === 'poor' ? 0.032 : 0.024;
          const speechThreshold = Math.max(minThreshold, noiseFloor * multiplier);

          if (rms >= speechThreshold) {
            if (!isSpeaking) {
              candidateChunks.push(copy);
              if (rms > candidateMaxRms) candidateMaxRms = rms;

              // Commit to speaking only if sustained >= 2 chunks (~200ms) or single high-energy chunk (RMS >= 0.050)
              if (candidateChunks.length >= 2 || candidateMaxRms >= 0.050) {
                isSpeaking = true;
                console.log(`[${getLogTimestamp()}] 🎤 [User Speaking] Started (RMS=${candidateMaxRms.toFixed(3)})`);
                this.callbacks?.onVoiceStart?.();
                this.callbacks?.onUserSpeechDetected?.();

                // Flush pre-roll buffer so initial consonants (e.g. "p", "t", "s") are not clipped
                while (preRollBuffer.length > 0) {
                  const preChunk = preRollBuffer.shift();
                  if (preChunk) this.callbacks?.onAudioData(preChunk);
                }

                for (const cand of candidateChunks) {
                  this.callbacks?.onAudioData(cand);
                }
                candidateChunks = [];
                candidateMaxRms = 0;
                hangoverRemaining = HANGOVER_CHUNKS;
              }
            } else {
              hangoverRemaining = HANGOVER_CHUNKS;
              this.callbacks?.onAudioData(copy);
            }
          } else if (hangoverRemaining > 0) {
            // Voice tail / natural decay / micro-pause between words - send audio chunk
            hangoverRemaining--;
            this.callbacks?.onAudioData(copy);
          } else {
            if (candidateChunks.length > 0) {
              // Discard transient spike (murmur/breath/click) without starting a speech turn
              candidateChunks = [];
              candidateMaxRms = 0;
            }

            // Silence: conclude speech turn cleanly (every committed onVoiceStart always emits onVoiceEnd)
            if (isSpeaking) {
              isSpeaking = false;
              this.callbacks?.onVoiceEnd?.();
            }

            // Maintain a 3-chunk pre-roll queue (~300ms)
            if (preRollBuffer.length >= 3) {
              preRollBuffer.shift();
            }
            preRollBuffer.push(copy);
          }
        }),
      );

      this.statusSub = stream.addListener('audioStreamStatus', (status: any) =>
        traceCallback('capture.status', () => {
          if (status && typeof status.isStreaming === 'boolean') {
            this.isRec = status.isStreaming;
          }
        }),
      );

      await stream.start();
      this.stream = stream;
      this.isRec = true;

      // Track active global stream
      activeGlobalStream = stream;
      activeGlobalBufferSub = this.bufferSub;
      activeGlobalStatusSub = this.statusSub;

      // On iOS, ensure session remains in playAndRecord with speaker routing
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        interruptionMode: 'duckOthers',
      });

      console.log(`[${getLogTimestamp()}] [NativeAudioCapture] Real-time 16kHz PCM microphone stream with VAD active`);
    } catch (err: any) {
      console.error(`[${getLogTimestamp()}] [NativeAudioCapture] Failed to start native recording stream:`, err);
      this.stop();
      callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.isRec = false;

    if (this.bufferSub) {
      try {
        this.bufferSub.remove();
      } catch {}
      this.bufferSub = null;
    }

    if (this.statusSub) {
      try {
        this.statusSub.remove();
      } catch {}
      this.statusSub = null;
    }

    if (this.stream) {
      try {
        this.stream.stop();
      } catch {}
      this.stream = null;
    }

    if (activeGlobalStream === this.stream || activeGlobalStream) {
      try { activeGlobalStream.stop(); } catch {}
      activeGlobalStream = null;
    }
    activeGlobalBufferSub = null;
    activeGlobalStatusSub = null;

    this.callbacks?.onVolumeChange?.(0);
    this.callbacks = null;
  }

  isRecording(): boolean {
    return this.isRec;
  }

  setNetworkQuality(quality: 'good' | 'fair' | 'poor'): void {
    this.networkQuality = quality;
  }
}

export const createAudioCapture = (): IAudioCapture => new NativeAudioCapture();
