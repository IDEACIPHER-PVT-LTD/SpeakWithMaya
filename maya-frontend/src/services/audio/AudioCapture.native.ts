import {
  AudioModule,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import { IAudioCapture, AudioCaptureCallbacks } from './AudioCapture';
import { getLogTimestamp } from '@/utils/time';
import { traceCallback } from '@/utils/audio-debug';
import { createVadGate, type VadGate } from './vad-gate';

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
  private gate: VadGate | null = null;
  private passthrough: boolean = false;
  private firstBufferTimer: ReturnType<typeof setTimeout> | null = null;
  private hasReceivedBuffer: boolean = false;
  private restartCount: number = 0;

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
        const err = new Error(
          `Microphone permission was not granted (canAskAgain=${Boolean(perm.canAskAgain)})`,
        ) as Error & { canAskAgain?: boolean };
        err.canAskAgain = Boolean(perm.canAskAgain);
        throw err;
      }

      // Audio mode is configured once per call in AudioPlayer.init() to avoid mid-call AVAudioSession resets.
      this.restartCount = 0;

      // Native real-time PCM microphone streaming (16kHz, 16-bit mono)
      const stream = new AudioModule.AudioStream({
        sampleRate: 16000,
        channels: 1,
        encoding: 'int16',
      });

      // Shared voice detection (vad-gate.ts): same rules on web and native, silence counted in ms
      this.gate = createVadGate({
        preRollMs: 300, // ~3 x 100 ms native chunks
        goodMultiplier: 2.15,
        callbacks: {
          onAudioData: (c) => this.callbacks?.onAudioData(c),
          onVolumeChange: (v) => this.callbacks?.onVolumeChange?.(v),
          onVoiceStart: () => this.callbacks?.onVoiceStart?.(),
          onVoiceEnd: () => this.callbacks?.onVoiceEnd?.(),
          onUserSpeechDetected: () => this.callbacks?.onUserSpeechDetected?.(),
          isOutputPlaying: () => Boolean(this.callbacks?.isOutputPlaying?.()),
        },
        log: (message) => console.log(`[${getLogTimestamp()}] 🎤 [VAD] ${message}`),
      });
      this.gate.setNetworkQuality(this.networkQuality);
      this.gate.setPassthrough(this.passthrough);

      this.bufferSub = stream.addListener('audioStreamBuffer', (event: any) =>
        traceCallback('capture.audioBuffer', () => {
          if (!this.isRec) return;
          const pcmData = event?.data as ArrayBuffer;
          if (!pcmData || pcmData.byteLength === 0) return;
          if (!this.hasReceivedBuffer) {
            this.hasReceivedBuffer = true;
            if (this.firstBufferTimer) {
              clearTimeout(this.firstBufferTimer);
              this.firstBufferTimer = null;
            }
            console.log(`[${getLogTimestamp()}] [NativeAudioCapture] mic_first_buffer bytes=${pcmData.byteLength}`);
            this.callbacks?.onDiagnostic?.('mic_first_buffer', `bytes=${pcmData.byteLength}`);
          }

          // CRITICAL: Copy the NativeArrayBuffer into a regular JS ArrayBuffer immediately.
          const copy = new ArrayBuffer(pcmData.byteLength);
          new Uint8Array(copy).set(new Uint8Array(pcmData));
          try {
            this.gate?.process(copy);
          } catch {}
        }),
      );

      this.statusSub = stream.addListener('audioStreamStatus', (status: any) =>
        traceCallback('capture.status', () => {
          console.log(`[${getLogTimestamp()}] [NativeAudioCapture] audioStreamStatus: ${JSON.stringify(status)}`);
          if (status && typeof status.isStreaming === 'boolean') {
            const wasRec = this.isRec;
            this.isRec = status.isStreaming;
            // If native stream stopped unexpectedly while call is active, report and try up to 3 restarts
            if (wasRec && !status.isStreaming && this.stream === stream) {
              this.callbacks?.onDiagnostic?.('mic_stream_stopped', `restarts=${this.restartCount}`);
              if (this.restartCount < 3) {
                this.restartCount += 1;
                console.warn(`[${getLogTimestamp()}] [NativeAudioCapture] ⚠️ Stream stopped unexpectedly; attempting restart #${this.restartCount}`);
                Promise.resolve(stream.start())
                  .then(() => {
                    if (this.stream === stream) {
                      this.isRec = true;
                    }
                  })
                  .catch((err: any) => {
                    console.warn(`[${getLogTimestamp()}] [NativeAudioCapture] Restart #${this.restartCount} failed:`, err?.message || err);
                  });
              }
            }
          }
        }),
      );

      await stream.start();
      this.stream = stream;
      this.isRec = true;
      this.hasReceivedBuffer = false;
      if (this.firstBufferTimer) {
        clearTimeout(this.firstBufferTimer);
      }
      this.firstBufferTimer = setTimeout(() => {
        this.firstBufferTimer = null;
        if (this.isRec && !this.hasReceivedBuffer) {
          console.warn(`[${getLogTimestamp()}] [NativeAudioCapture] ⚠️ No audio buffers received within 2500ms of start`);
          this.callbacks?.onDiagnostic?.('mic_no_buffers_2500ms');
        }
      }, 2500);

      // Track active global stream
      activeGlobalStream = stream;
      activeGlobalBufferSub = this.bufferSub;
      activeGlobalStatusSub = this.statusSub;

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
    this.hasReceivedBuffer = false;
    if (this.firstBufferTimer) {
      clearTimeout(this.firstBufferTimer);
      this.firstBufferTimer = null;
    }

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
    this.gate?.setNetworkQuality(quality);
  }

  setPassthrough(enabled: boolean): void {
    this.passthrough = enabled;
    this.gate?.setPassthrough(enabled);
  }
}

export const createAudioCapture = (): IAudioCapture => new NativeAudioCapture();
