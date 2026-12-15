import { IAudioCapture, AudioCaptureCallbacks } from './AudioCapture';
import { getLogTimestamp } from '@/utils/time';
import { ensureWorkletModule, getSharedAudioContext } from './web-audio-session';
import { createVadGate, type VadGate } from './vad-gate';

export class WebAudioCapture implements IAudioCapture {
  private audioCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private recording: boolean = false;
  private callbacks: AudioCaptureCallbacks | null = null;
  private networkQuality: 'good' | 'fair' | 'poor' = 'good';
  private passthrough: boolean = false;
  private gate: VadGate | null = null;

  async start(callbacks: AudioCaptureCallbacks): Promise<void> {
    if (this.recording) return;
    this.callbacks = callbacks;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        throw new Error('Microphone access requires a secure HTTPS connection. Please load this page over HTTPS.');
      }
      throw new Error('Microphone access is not supported in this browser.');
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // Track microphone hardware/browser mute state
      const audioTrack = this.stream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.onmute = () => {
          this.callbacks?.onMuteStateChange?.(true);
        };
        audioTrack.onunmute = () => {
          this.callbacks?.onMuteStateChange?.(false);
        };
        this.callbacks?.onMuteStateChange?.(audioTrack.muted);
      }

      // Same shared context as Maya's voice (web-audio-session): one context per visit instead
      // of a new one per call / reconnect, which iOS limits and may keep muted.
      const sharedCtx = getSharedAudioContext();
      if (!sharedCtx) throw new Error('Web Audio is not supported in this browser.');
      this.audioCtx = sharedCtx;

      if (this.audioCtx.state !== 'running') {
        // Bounded wait: resume() never settles when the browser refuses it (no tap yet).
        await Promise.race([this.audioCtx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1000))]);
      }

      await ensureWorkletModule(this.audioCtx, '/audio-processor.js');

      this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
      this.workletNode = new AudioWorkletNode(this.audioCtx, 'pcm-downsampler-processor');
      // Shared voice detection (vad-gate.ts): same rules on web and native, silence counted in ms
      this.gate = createVadGate({
        preRollMs: 320, // ~4 x 80 ms worklet chunks
        goodMultiplier: 2.2,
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

      this.workletNode.port.onmessage = (event) => {
        if (!this.recording) return;
        const chunk = event.data as ArrayBuffer;
        if (chunk && chunk.byteLength > 0) this.gate?.process(chunk);
      };

      this.sourceNode.connect(this.workletNode);
      this.recording = true;
    } catch (err: any) {
      this.stop();
      callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.recording = false;

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {}
      this.workletNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {}
      this.sourceNode = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    // The shared context is not closed: Maya's voice and the next call keep using it.
    this.audioCtx = null;

    this.callbacks = null;
  }

  isRecording(): boolean {
    return this.recording;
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

export const createAudioCapture = (): IAudioCapture => new WebAudioCapture();
