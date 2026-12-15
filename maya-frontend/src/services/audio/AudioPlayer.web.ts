import { IAudioPlayer, AudioPlayerCallbacks } from './AudioPlayer';
import { analyserLevel } from './voice-meter';
import {
  ensureWorkletModule,
  getSharedAudioContext,
  resumeAudio as resumeSharedAudio,
} from './web-audio-session';

export class WebAudioPlayer implements IAudioPlayer {
  private audioCtx: AudioContext | null = null;
  private playerNode: AudioWorkletNode | null = null;
  private callbacks?: AudioPlayerCallbacks;
  private playing: boolean = false;
  /** Measures what the speaker is playing right now (voice-synced glow). */
  private analyser: AnalyserNode | null = null;
  private analyserBuf: Float32Array | null = null;
  private playbackRate: number = 1;

  async init(callbacks?: AudioPlayerCallbacks): Promise<void> {
    this.callbacks = callbacks;

    // A reconnect calls init() again without stop(): drop the previous node so two players
    // never feed the speakers at once.
    this.disconnectNodes();

    // The one shared context, started inside the tap that began the call (web-audio-session).
    // A context created here, after the connect wait or on a reconnect, is one iOS keeps muted.
    const audioCtx = getSharedAudioContext();
    if (!audioCtx) throw new Error('Web Audio is not supported in this browser.');
    this.audioCtx = audioCtx;
    console.log('[WebAudioPlayer] 🔊 Using shared AudioContext, state:', audioCtx.state);
    if (audioCtx.state !== 'running') {
      // Not awaited: when the browser refuses (page refreshed, no tap yet) this never settles.
      audioCtx.resume().catch(() => {});
    }

    await ensureWorkletModule(audioCtx, '/audio-player-processor.js');

    this.playerNode = new AudioWorkletNode(audioCtx, 'pcm-player-processor');
    this.playerNode.port.onmessage = (event) => {
      const msg = event.data;
      if (msg && msg.state) {
        this.playing = msg.state === 'speaking';
        this.callbacks?.onPlaybackStateChange?.(msg.state);
        if (msg.state === 'idle') {
          this.callbacks?.onVolumeChange?.(0);
        }
      }
    };

    this.playerNode.connect(this.audioCtx.destination);
    if (this.playbackRate !== 1) {
      this.playerNode.port.postMessage({ type: 'set_rate', rate: this.playbackRate });
    }

    // Parallel tap for visuals only (not connected to the speakers, adds no latency)
    try {
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512; // ~21 ms window at 24 kHz
      this.analyser.smoothingTimeConstant = 0;
      this.analyserBuf = new Float32Array(this.analyser.fftSize);
      this.playerNode.connect(this.analyser);
    } catch {
      this.analyser = null;
    }
  }

  getOutputLevel(): number {
    if (!this.analyser || !this.analyserBuf || !this.playing) return 0;
    return analyserLevel(this.analyser, this.analyserBuf);
  }

  async resume(): Promise<void> {
    const running = await resumeSharedAudio();
    console.log('[WebAudioPlayer] AudioContext resume requested, running:', running);
  }

  /** Restarts the context when the browser paused it ('suspended', or iOS 'interrupted'). */
  private ensureRunning(): void {
    const c = this.audioCtx;
    if (c && c.state !== 'running' && c.state !== 'closed') {
      c.resume().catch(() => {});
    }
  }

  playPcmChunk(base64Pcm: string): void {
    if (!this.playerNode || !base64Pcm) return;

    this.ensureRunning();

    try {
      // Decode base64 to binary byte string
      const binaryString = atob(base64Pcm);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      // Convert Int16 little-endian samples to Float32 [-1.0, 1.0] and compute RMS
      const int16View = new Int16Array(bytes.buffer);
      const float32Samples = new Float32Array(int16View.length);
      let sumSquares = 0;
      for (let i = 0; i < int16View.length; i++) {
        const val = int16View[i];
        const norm = val < 0 ? val / 32768.0 : val / 32767.0;
        float32Samples[i] = norm;
        sumSquares += norm * norm;
      }

      const rms = Math.sqrt(sumSquares / int16View.length);
      const volume = Math.min(1, Math.max(0, rms * 5.0));
      this.callbacks?.onVolumeChange?.(volume);

      this.playerNode.port.postMessage({
        type: 'audio',
        samples: float32Samples,
      });
    } catch (err: any) {
      this.callbacks?.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  playFloat32Chunk(samples: Float32Array): void {
    if (!this.playerNode || !samples || samples.length === 0) return;

    this.ensureRunning();

    try {
      // Calculate RMS for visual volume feedback
      let sumSquares = 0;
      for (let i = 0; i < samples.length; i++) {
        sumSquares += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sumSquares / samples.length);
      const volume = Math.min(1, Math.max(0, rms * 5.0));
      this.callbacks?.onVolumeChange?.(volume);

      // Post Float32 samples directly to PCM player AudioWorklet
      this.playerNode.port.postMessage({
        type: 'audio',
        samples,
      });
    } catch (err: any) {
      this.callbacks?.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  flush(): void {
    this.playerNode?.port.postMessage({ type: 'flush' });
  }

  setJitterBuffer(targetMs: number): void {
    const prebufferSamples = Math.round((targetMs / 1000) * 24000);
    this.playerNode?.port.postMessage({
      type: 'set_jitter_buffer',
      prebufferSamples,
    });
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.5, Math.min(2.0, rate));
    this.playerNode?.port.postMessage({ type: 'set_rate', rate: this.playbackRate });
  }

  clear(): void {
    // Instant interruption / barge-in (< 300ms)
    this.playing = false;
    this.playerNode?.port.postMessage({ type: 'clear' });
    this.callbacks?.onPlaybackStateChange?.('idle');
    this.callbacks?.onVolumeChange?.(0);
  }

  private disconnectNodes(): void {
    if (this.playerNode) {
      try {
        this.playerNode.port.onmessage = null;
        this.playerNode.disconnect();
      } catch {}
      this.playerNode = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {}
      this.analyser = null;
    }
  }

  async stop(): Promise<void> {
    this.clear();
    this.disconnectNodes();
    // The shared context stays open: the next call (or a reconnect) reuses it, so it never has
    // to be unlocked again without a tap. Closing it is what used to leave iOS calls silent.
    this.audioCtx = null;
  }

  isPlaying(): boolean {
    return this.playing;
  }
}

export const createAudioPlayer = (): IAudioPlayer => new WebAudioPlayer();
