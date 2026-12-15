import {
  createAudioPlaylist,
  setAudioModeAsync,
  type AudioPlaylist,
} from 'expo-audio';
import { PlaybackEnvelope } from './voice-meter';
import { AUDIO_DEBUG, traceCallback } from '@/utils/audio-debug';
import { deleteCacheAudioFile, writeCacheAudioFile } from '@/utils/cache-audio-file';
import { IAudioPlayer, AudioPlayerCallbacks } from './AudioPlayer';

function writeString(view: DataView, offset: number, string: string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Raw PCM16 chunks (already decoded once) -> one WAV data URI. Only one base64 encode per track. */
function buildWavDataUriFromPcmChunks(
  chunks: Uint8Array[],
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16,
): string {
  let dataLength = 0;
  for (let i = 0; i < chunks.length; i++) dataLength += chunks[i].length;

  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  // RIFF chunk descriptor
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(view, 8, 'WAVE');

  // fmt sub-chunk
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data sub-chunk
  writeString(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  const u8 = new Uint8Array(buffer, 44);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    u8.set(chunks[i], offset);
    offset += chunks[i].length;
  }

  return `data:audio/wav;base64,${bytesToBase64(new Uint8Array(buffer))}`;
}

/** Same WAV, as raw bytes (header + PCM), for writing straight to a file. */
function buildWavBytesFromPcmChunks(chunks: Uint8Array[], sampleRate = 24000): Uint8Array {
  let dataLength = 0;
  for (let i = 0; i < chunks.length; i++) dataLength += chunks[i].length;
  const wav = new Uint8Array(44 + dataLength);
  const view = new DataView(wav.buffer);
  const tag = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) wav[off + i] = str.charCodeAt(i);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataLength, true);
  let offset = 44;
  for (let i = 0; i < chunks.length; i++) {
    wav.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return wav;
}

export class NativeAudioPlayer implements IAudioPlayer {
  private callbacks?: AudioPlayerCallbacks;
  private playlist: AudioPlaylist | null = null;
  private statusSub: any = null;
  /** Raw PCM16 LE bytes (24 kHz mono), decoded once on arrival. */
  private queue: Uint8Array[] = [];
  private isPlayingAudio: boolean = false;
  /**
   * Batch by audio DURATION, not chunk count: raw-PCM chunks are ~250-600ms each but Opus
   * delivers 20ms packets, and every batch becomes a separate playlist track with a small
   * gap between tracks. 24kHz 16-bit mono = 48 bytes per ms.
   */
  private readonly initialBatchBytes: number = 300 * 48; // start playback after ~300ms buffered
  private readonly chunkBatchBytes: number = 700 * 48; // then append ~700ms+ tracks
  private queueBytes: number = 0;
  private lastBatchSec: number = 0;
  /** Cache files backing the current playlist's tracks; deleted when the playlist is replaced. */
  private trackFiles: string[] = [];
  /**
   * Armed when an ENDED playlist is restarted via skipTo/play. If playback has not actually
   * started when it fires, the player gives up and goes idle: a playlist that never restarts
   * used to leave the call stuck in "Maya is speaking" with the mic gated (seen on Android).
   */
  private restartCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly restartTimeoutMs: number = 1500;
  private lastErrorReported: string = '';
  private firstAddAtMs: number = 0;
  private idleDebounceTimer: any = null;
  private completionGuardTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Flushes the leftover (below-threshold) chunks once the stream pauses. Without it the last
   * words of a reply sat in the queue until the playlist had already ENDED, and Android's
   * ExoPlayer ignores play() in that state, so the tail of the sentence was never heard.
   */
  private tailFlushTimer: any = null;
  private readonly tailFlushMs: number = 120;
  /** Latest playlist status, used to tell "ended" apart from "not started yet". */
  private lastStatus: { playing: boolean; isBuffering: boolean; currentIndex: number; trackCount: number } | null = null;
  /** True once the current playlist has actually played; before that, not-playing just means loading. */
  private hasStartedPlaying: boolean = false;
  /** True once AVQueuePlayer/ExoPlayer emits didJustFinish for the final track; cleared when new tracks are added. */
  private lastTrackDidFinish: boolean = false;
  /** Duration (sec) of each track in the current playlist, by index: lets captions follow real playback. */
  private trackDurSec: number[] = [];
  /** Position inside the current track from the last status update, and when it was received. */
  private statusPosSec: number = 0;
  private statusAtMs: number = 0;
  /** Loudness slices scheduled at the moment they will be heard (voice-synced glow). */
  private envelope = new PlaybackEnvelope(300);

  /** Dev only: detects JS-thread stalls (captions and playback status freeze while blocked). */
  private stallTimer: any = null;
  private stallLastTickMs: number = 0;
  private playbackRate: number = 1;

  async init(callbacks?: AudioPlayerCallbacks): Promise<void> {
    this.callbacks = callbacks;
    if (AUDIO_DEBUG && !this.stallTimer) {
      this.stallLastTickMs = Date.now();
      this.stallTimer = setInterval(() => {
        const now = Date.now();
        const lateMs = now - this.stallLastTickMs - 100;
        this.stallLastTickMs = now;
        if (lateMs > 150) {
          console.warn(`[JSStall] ⚠️ JS thread was blocked ~${lateMs}ms (captions/status frozen meanwhile; playing=${this.isPlayingAudio})`);
        }
      }, 100);
    }
    if (!callbacks?.skipAudioModeSetup) {
      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          interruptionMode: 'duckOthers',
        });
        console.log('[NativeAudioPlayer] AudioMode configured for native playback with expo-audio');
      } catch (e) {
        console.warn('[NativeAudioPlayer] Error initializing audio mode:', e);
      }
    }

    this.setupPlaylist();
  }

  private setupPlaylist(): void {
    if (this.statusSub) {
      try {
        this.statusSub.remove();
      } catch {}
      this.statusSub = null;
    }

    if (this.idleDebounceTimer) {
      clearTimeout(this.idleDebounceTimer);
      this.idleDebounceTimer = null;
    }
    this.clearCompletionGuard();
    this.clearTailFlushTimer();

    if (this.playlist) {
      try {
        this.playlist.destroy();
        this.deleteTrackFiles();
      } catch {}
      this.playlist = null;
    }
    this.lastStatus = null;
    this.hasStartedPlaying = false;
    this.lastTrackDidFinish = false;
    this.trackDurSec = [];
    this.statusPosSec = 0;
    this.statusAtMs = 0;

    try {
      this.playlist = createAudioPlaylist({
        sources: [],
        updateInterval: 50,
      });
      if (this.playbackRate !== 1) {
        try {
          (this.playlist as any).playbackRate = this.playbackRate;
        } catch {}
      }

      this.statusSub = this.playlist.addListener('playlistStatusUpdate', (status: any) =>
        traceCallback('player.statusUpdate', () => {
          const isPlaying = !!status.playing;
          const isBuffering = !!status.isBuffering;
          // Partial updates (e.g. only trackCount after add()) keep the previous values
          const prev = this.lastStatus;
          this.lastStatus = {
            playing: typeof status.playing === 'boolean' ? status.playing : prev?.playing ?? false,
            isBuffering: typeof status.isBuffering === 'boolean' ? status.isBuffering : prev?.isBuffering ?? false,
            currentIndex: typeof status.currentIndex === 'number' ? status.currentIndex : prev?.currentIndex ?? 0,
            trackCount: typeof status.trackCount === 'number' ? status.trackCount : prev?.trackCount ?? 0,
          };
          if (isPlaying && !this.hasStartedPlaying && AUDIO_DEBUG) {
            console.log(
              `[NativeAudioPlayer] ▶️ Playback started ${Date.now() - this.firstAddAtMs}ms after first track was added`,
            );
          }
          if (isPlaying) {
            this.hasStartedPlaying = true;
            this.lastTrackDidFinish = false;
            this.clearRestartCheck();
          }
          const errMsg = status.error ? String(status.error?.message ?? status.error) : '';
          if (errMsg && errMsg !== this.lastErrorReported) {
            this.lastErrorReported = errMsg;
            this.callbacks?.onDiagnostic?.(
              'player_error',
              `${errMsg.slice(0, 160)} (track ${status.currentIndex ?? '?'}/${status.trackCount ?? '?'})`,
            );
          }
          if (typeof status.currentTime === 'number' && Number.isFinite(status.currentTime)) {
            this.statusPosSec = Math.max(0, status.currentTime);
            this.statusAtMs = Date.now();
          }
          // A trackCount-only update says nothing about playback state
          if (typeof status.playing !== 'boolean') return;

          // Check if playlist still has upcoming tracks or queued chunks to process
          const hasMoreTracks = status.trackCount > 0 && status.currentIndex < status.trackCount - 1;
          const hasQueued = this.queue.length > 0;
          if (status.didJustFinish === true && !hasMoreTracks && !hasQueued) {
            this.lastTrackDidFinish = true;
          }
          // On iOS AVQueuePlayer, once the last track finishes and currentItem becomes nil,
          // AudioUtils.isBuffering() returns true even though playback has ended. Do not let
          // that cancel the idle debounce timer.
          const effectivelyBuffering =
            isBuffering && !(this.lastTrackDidFinish && !isPlaying && !hasMoreTracks && !hasQueued);

          if (isPlaying || effectivelyBuffering) {
            if (this.idleDebounceTimer) {
              clearTimeout(this.idleDebounceTimer);
              this.idleDebounceTimer = null;
            }
            const hasActiveAudio =
              this.queue.length > 0 || (this.lastStatus.trackCount > 0 && !this.isPlaylistEnded());
            if (!this.isPlayingAudio && hasActiveAudio) {
              this.isPlayingAudio = true;
              if (AUDIO_DEBUG) {
                console.log('[NativeAudioPlayer] 🔁 state -> speaking', this.lastStatus);
              }
              this.callbacks?.onPlaybackStateChange?.('speaking');
            }
            if (this.isPlayingAudio && this.hasStartedPlaying) {
              this.scheduleCompletionGuard();
            }
          } else {
            if (hasMoreTracks || hasQueued) {
              if (this.idleDebounceTimer) {
                clearTimeout(this.idleDebounceTimer);
                this.idleDebounceTimer = null;
              }
              if (hasQueued) {
                this.enqueueBatchAndPlay(true);
              } else if (hasMoreTracks) {
                this.resumeFrom(status.currentIndex + 1);
              }
              return;
            }

            // Debounce idle declaration by 400ms for fast speakerphone unlock on Android & iOS
            if (!this.idleDebounceTimer && this.isPlayingAudio) {
              this.idleDebounceTimer = setTimeout(() => {
                traceCallback('player.idleDebounce', () => {
                  if (this.queue.length > 0) {
                    this.idleDebounceTimer = null;
                    this.enqueueBatchAndPlay();
                    return;
                  }
                  this.isPlayingAudio = false;
    this.lastTrackDidFinish = false;
                  if (AUDIO_DEBUG) {
                    console.log('[NativeAudioPlayer] 🔁 state -> idle', this.lastStatus);
                  }
                  this.callbacks?.onPlaybackStateChange?.('idle');
                  this.callbacks?.onVolumeChange?.(0);
                  this.idleDebounceTimer = null;
                });
              }, 400);
            }
          }
        }),
      );
    } catch (e) {
      console.warn('[NativeAudioPlayer] Error creating playlist:', e);
    }
  }

  async resume(): Promise<void> {}

  playPcmChunk(base64Pcm: string): void {
    if (!base64Pcm) return;
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(base64Pcm);
    } catch {
      return;
    }
    // Even length only, so the bytes map onto whole 16-bit samples
    const even = bytes.length & ~1;
    this.enqueuePcm16(new Int16Array(bytes.buffer, 0, even >> 1));
  }

  playPcm16Chunk(pcm: Int16Array): void {
    if (!pcm || pcm.length === 0) return;
    this.enqueuePcm16(pcm);
  }

  /** Every input format ends here: volume + glow envelope, then the byte queue. */
  private enqueuePcm16(int16: Int16Array): void {
    if (int16.length === 0) return;

    if (this.idleDebounceTimer) {
      clearTimeout(this.idleDebounceTimer);
      this.idleDebounceTimer = null;
    }

    // RMS volume for speech-reactive animations on native
    let sumSquares = 0;
    for (let i = 0; i < int16.length; i++) {
      const norm = int16[i] / 32768.0;
      sumSquares += norm * norm;
    }
    const rms = Math.sqrt(sumSquares / int16.length);
    this.callbacks?.onVolumeChange?.(Math.min(1, Math.max(0, rms * 5.0)));
    this.envelope.push(int16, 1 / 32768);

    const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
    this.queue.push(bytes);
    this.queueBytes += bytes.length;

    // Start playing once ~300ms is buffered; while playing, append in ~700ms tracks
    const requiredBytes = this.isPlayingAudio ? this.chunkBatchBytes : this.initialBatchBytes;
    if (this.queueBytes >= requiredBytes) {
      this.enqueueBatchAndPlay(true);
    }

    // If the stream pauses (end of reply, or a one-chunk reply), play what is left
    this.clearTailFlushTimer();
    if (this.queue.length > 0) {
      this.tailFlushTimer = setTimeout(() => {
        traceCallback('player.tailFlush', () => {
          this.tailFlushTimer = null;
          if (this.queue.length > 0) this.enqueueBatchAndPlay(true);
        });
      }, this.tailFlushMs);
    }
  }

  private clearCompletionGuard(): void {
    if (this.completionGuardTimer) {
      clearTimeout(this.completionGuardTimer);
      this.completionGuardTimer = null;
    }
  }

  /**
   * Safety net for iOS AVQueuePlayer: if all queued audio has finished playing
   * (getPendingSec() <= 0.05) but the native player never emitted playing=false,
   * transition to idle after 450ms instead of waiting 5s for speaking_watchdog.
   */
  private scheduleCompletionGuard(): void {
    this.clearCompletionGuard();
    const pendingMs = Math.max(0, Math.round(this.getPendingSec() * 1000));
    this.completionGuardTimer = setTimeout(() => {
      this.completionGuardTimer = null;
      if (!this.isPlayingAudio || !this.hasStartedPlaying) return;
      if (this.queue.length > 0 || this.getPendingSec() > 0.05) {
        this.scheduleCompletionGuard();
        return;
      }
      if (!this.idleDebounceTimer) {
        this.isPlayingAudio = false;
        this.callbacks?.onPlaybackStateChange?.('idle');
        this.callbacks?.onVolumeChange?.(0);
      }
    }, pendingMs + 450);
  }

  private clearTailFlushTimer(): void {
    if (this.tailFlushTimer) {
      clearTimeout(this.tailFlushTimer);
      this.tailFlushTimer = null;
    }
  }

  /** The playlist ran out of tracks after it had been playing (ExoPlayer STATE_ENDED). */
  private isPlaylistEnded(): boolean {
    const s = this.lastStatus;
    return !!s && this.hasStartedPlaying && !s.playing && !s.isBuffering;
  }

  /**
   * play() alone does not restart a playlist that has ENDED on Android (ExoPlayer stays in
   * STATE_ENDED), so jump to the next unplayed track first.
   */
  private resumeFrom(index: number): void {
    if (!this.playlist) return;
    try {
      if (this.isPlaylistEnded()) {
        this.playlist.skipTo(index);
        this.armRestartCheck(index);
      }
      this.playlist.play();
    } catch (err: any) {
      this.callbacks?.onDiagnostic?.('playlist_restart_error', String(err?.message ?? err).slice(0, 160));
    }
  }

  private armRestartCheck(index: number): void {
    if (this.restartCheckTimer) return; // one pending check is enough
    const trackCount = this.lastStatus?.trackCount ?? -1;
    this.restartCheckTimer = setTimeout(() => {
      this.restartCheckTimer = null;
      if (!this.isPlayingAudio || this.lastStatus?.playing) return; // it restarted
      const unheard = this.getPendingSec();
      this.callbacks?.onDiagnostic?.(
        'playlist_restart_failed',
        `track ${index}/${trackCount} did not start within ${this.restartTimeoutMs}ms; dropped ${unheard.toFixed(1)}s of audio`,
      );
      this.clear(); // goes idle: releases "Maya is speaking" and the mic gate
    }, this.restartTimeoutMs);
  }

  private clearRestartCheck(): void {
    if (this.restartCheckTimer) {
      clearTimeout(this.restartCheckTimer);
      this.restartCheckTimer = null;
    }
  }

  private assembleBatchWavUri(maxChunks?: number): string | null {
    if (this.queue.length === 0) return null;
    const limit = maxChunks ?? this.queue.length;
    const batch = this.queue.splice(0, limit);
    const batchBytes = batch.reduce((n, c) => n + c.length, 0);
    this.lastBatchSec = batchBytes / 48000;
    this.queueBytes = this.queue.length === 0 ? 0 : Math.max(0, this.queueBytes - batchBytes);
    // Preferred: write the WAV bytes to a cache file (native write, no base64 encode in JS and no
    // 40-80 KB data URI for ExoPlayer to decode). Fallback: the old data URI.
    const fileUri = writeCacheAudioFile(buildWavBytesFromPcmChunks(batch, 24000), 'maya-track', 'wav');
    if (fileUri) return fileUri;
    return buildWavDataUriFromPcmChunks(batch, 24000, 1, 16);
  }

  private enqueueBatchAndPlay(drainAll: boolean = false): void {
    traceCallback('player.enqueueBatch', () => {
      this.enqueueBatchAndPlayInner(drainAll);
    });
  }

  private enqueueBatchAndPlayInner(drainAll: boolean = false): void {
    if (!this.playlist) {
      this.setupPlaylist();
    }
    if (!this.playlist || this.queue.length === 0) return;

    if (this.idleDebounceTimer) {
      clearTimeout(this.idleDebounceTimer);
      this.idleDebounceTimer = null;
    }

    // Drain everything queued (or at most 16 chunks) to minimize track switches
    const buildStartMs = Date.now();
    const chunkCount = drainAll ? this.queue.length : Math.min(this.queue.length, 16);
    const dataUri = this.assembleBatchWavUri(chunkCount);
    if (!dataUri) return;
    const buildMs = Date.now() - buildStartMs;
    if (AUDIO_DEBUG && buildMs > 20) {
      console.log(`[NativeAudioPlayer] ⏱️ WAV build took ${buildMs}ms for ${chunkCount} chunks (${this.lastBatchSec.toFixed(2)}s, ${dataUri.startsWith('file:') ? 'file' : `data URI ${Math.round(dataUri.length / 1024)}KB`})`);
    }

    try {
      this.lastTrackDidFinish = false;
      if (!this.isPlayingAudio) {
        this.setupPlaylist();
        this.playlist!.add({ uri: dataUri });
        // Registered after setupPlaylist(), which deletes the previous playlist's files
        if (dataUri.startsWith('file:')) this.trackFiles.push(dataUri);
        this.trackDurSec.push(this.lastBatchSec);
        this.firstAddAtMs = Date.now();
        if (AUDIO_DEBUG) console.log(`[NativeAudioPlayer] 🎵 Track #0 added (${this.lastBatchSec.toFixed(2)}s) - starting playlist`);
        this.isPlayingAudio = true;
        this.callbacks?.onPlaybackStateChange?.('speaking');
        this.playlist!.play();
      } else {
        // Index the new track will get (trackCount before add)
        const newIndex = this.playlist.trackCount;
        this.playlist.add({ uri: dataUri });
        if (dataUri.startsWith('file:')) this.trackFiles.push(dataUri);
        this.trackDurSec[newIndex] = this.lastBatchSec;
        if (AUDIO_DEBUG) {
          console.log(
            `[NativeAudioPlayer] 🎵 Track #${newIndex} added (${this.lastBatchSec.toFixed(2)}s, unheard=${this.getPendingSec().toFixed(2)}s)${this.isPlaylistEnded() ? ' - playlist had ENDED, restarting via skipTo' : ''}`,
          );
        }
        // If the previous tracks already finished, ExoPlayer is ENDED and play() is a no-op:
        // resumeFrom() seeks to the new track first so it is actually heard.
        this.resumeFrom(newIndex);
      }
    } catch (err) {
      console.warn('[NativeAudioPlayer] Error adding audio batch to playlist:', err);
    }
  }

  flush(): void {
    // When turn completes, cancel any pending idle timer and flush remaining chunks into playlist in a single batch
    if (this.idleDebounceTimer) {
      clearTimeout(this.idleDebounceTimer);
      this.idleDebounceTimer = null;
    }
    this.clearCompletionGuard();
    this.clearTailFlushTimer();
    if (this.queue.length > 0) {
      this.enqueueBatchAndPlay(true);
    }
  }

  private deleteTrackFiles(): void {
    if (this.trackFiles.length === 0) return;
    traceCallback('player.deleteTrackFiles', () => {
      const files = this.trackFiles;
      this.trackFiles = [];
      for (const uri of files) deleteCacheAudioFile(uri);
    });
  }

  getOutputLevel(): number {
    return this.envelope.levelNow();
  }

  /**
   * Seconds of audio handed to this player that have not been heard yet: the JS queue, tracks
   * after the current one, and the rest of the current track (interpolated between the 50ms
   * status updates). Captions follow this instead of guessing when ExoPlayer actually starts.
   */
  getPendingSec(): number {
    let pending = this.queueBytes / 48000;
    const s = this.lastStatus;
    const n = this.trackDurSec.length;
    if (n === 0) return pending;
    if (!s || !this.hasStartedPlaying) {
      // Tracks added but playback has not started yet: nothing heard
      for (let i = 0; i < n; i++) pending += this.trackDurSec[i] || 0;
      return pending;
    }
    const ci = Math.min(Math.max(0, s.currentIndex), n - 1);
    for (let i = ci + 1; i < n; i++) pending += this.trackDurSec[i] || 0;
    if (this.isPlaylistEnded() && ci >= n - 1) return pending;
    const dur = this.trackDurSec[ci] || 0;
    const elapsed = s.playing && this.statusAtMs > 0 ? (Date.now() - this.statusAtMs) / 1000 : 0;
    const pos = Math.min(dur, this.statusPosSec + elapsed);
    return pending + Math.max(0, dur - pos);
  }

  clear(): void {
    // Instant barge-in interruption (< 300ms)
    this.envelope.clear();
    this.queue = [];
    this.queueBytes = 0;
    this.isPlayingAudio = false;
    this.lastTrackDidFinish = false;
    this.clearTailFlushTimer();
    this.clearCompletionGuard();
    this.clearRestartCheck();
    this.trackDurSec = [];

    if (this.idleDebounceTimer) {
      clearTimeout(this.idleDebounceTimer);
      this.idleDebounceTimer = null;
    }

    if (this.playlist) {
      try {
        this.playlist.pause();
        this.playlist.clear();
        this.deleteTrackFiles();
      } catch {}
    }

    this.callbacks?.onPlaybackStateChange?.('idle');
    this.callbacks?.onVolumeChange?.(0);
  }

  playFloat32Chunk(samples: Float32Array): void {
    if (!samples || samples.length === 0) return;
    const len = samples.length;
    const int16 = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      int16[i] = s < 0 ? s * 32768 : s * 32767;
    }
    this.enqueuePcm16(int16);
  }

  setJitterBuffer(_targetMs: number): void {
    // Native expo-audio playlist manages hardware jitter buffers automatically
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.5, Math.min(2.0, rate));
    if (this.playlist) {
      try {
        (this.playlist as any).playbackRate = this.playbackRate;
      } catch {}
    }
  }

  async stop(): Promise<void> {
    if (this.stallTimer) {
      clearInterval(this.stallTimer);
      this.stallTimer = null;
    }
    this.clear();
  }

  isPlaying(): boolean {
    return this.isPlayingAudio;
  }
}

export const createAudioPlayer = (): IAudioPlayer => new NativeAudioPlayer();
