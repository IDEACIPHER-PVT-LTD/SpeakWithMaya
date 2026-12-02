import { IAudioCapture, AudioCaptureCallbacks } from './AudioCapture';
import { getLogTimestamp } from '@/utils/time';
import { ensureWorkletModule, getSharedAudioContext } from './web-audio-session';

export class WebAudioCapture implements IAudioCapture {
  private audioCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private recording: boolean = false;
  private callbacks: AudioCaptureCallbacks | null = null;
  private networkQuality: 'good' | 'fair' | 'poor' = 'good';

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
      let chunkCount = 0;
      let noiseFloor = 0.010;
      let isSpeaking = false;
      let hangoverRemaining = 0;
      let candidateChunks: ArrayBuffer[] = [];
      let candidateMaxRms = 0;
      const preRollBuffer: ArrayBuffer[] = [];
      const HANGOVER_CHUNKS = 8; // ~640ms snappy silence cutoff while preserving mid-clause pauses via pre-roll

      this.workletNode.port.onmessage = (event) => {
        if (!this.recording) return;
        const chunk = event.data as ArrayBuffer;
        if (chunk && chunk.byteLength > 0) {
          chunkCount++;

          // Calculate RMS voice strength for real-time visual feedback
          const int16 = new Int16Array(chunk);
          let sumSquares = 0;
          for (let i = 0; i < int16.length; i++) {
            const norm = int16[i] / 32768.0;
            sumSquares += norm * norm;
          }
          const rms = Math.sqrt(sumSquares / int16.length);

          // Update adaptive noise floor during quiet room / idle ambiance (prevent fan noise from sticking below threshold)
          if (rms < 0.016) {
            noiseFloor = noiseFloor * 0.95 + rms * 0.05;
          } else if (!isSpeaking && rms < 0.045) {
            noiseFloor = Math.min(0.032, noiseFloor * 0.985 + rms * 0.015);
          }

          // Check if speaker is outputting AI audio or room echo is decaying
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

          // Scale RMS so conversational voice maps from 0.0 to 1.0 (noise gate < noiseFloor)
          const volume = rms < noiseFloor ? 0 : Math.min(1, Math.max(0, (rms - noiseFloor) * 7.5));
          this.callbacks?.onVolumeChange?.(volume);

          // Client-Side VAD & Silence Gate: adapts dynamically to network quality to avoid spurious 3G uploads
          const multiplier = this.networkQuality === 'poor' ? 2.6 : 2.2;
          const minThreshold = this.networkQuality === 'poor' ? 0.032 : 0.024;
          const speechThreshold = Math.max(minThreshold, noiseFloor * multiplier);

          if (rms >= speechThreshold) {
            if (!isSpeaking) {
              candidateChunks.push(chunk);
              if (rms > candidateMaxRms) candidateMaxRms = rms;

              // Commit to speaking if sustained for >= 2 chunks (~160ms) or single high-energy spoken chunk (RMS >= 0.050)
              if (candidateChunks.length >= 2 || candidateMaxRms >= 0.050) {
                isSpeaking = true;
                console.log(`[${getLogTimestamp()}] 🎤 [User Speaking] Started (RMS=${candidateMaxRms.toFixed(3)})`);
                this.callbacks?.onVoiceStart?.();
                this.callbacks?.onUserSpeechDetected?.();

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
              this.callbacks?.onAudioData(chunk);
            }
          } else if (hangoverRemaining > 0) {
            hangoverRemaining--;
            this.callbacks?.onAudioData(chunk);
          } else {
            if (candidateChunks.length > 0) {
              // Discard transient spike (murmur/breath/click) without starting a speech turn
              candidateChunks = [];
              candidateMaxRms = 0;
            }

            if (isSpeaking) {
              isSpeaking = false;
              this.callbacks?.onVoiceEnd?.();
            }

            // ~320ms pre-roll (4 x 80ms) so first syllables reach Gemini before activityStart's speech
            if (preRollBuffer.length >= 4) {
              preRollBuffer.shift();
            }
            preRollBuffer.push(chunk);
          }
        }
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
  }
}

export const createAudioCapture = (): IAudioCapture => new WebAudioCapture();
