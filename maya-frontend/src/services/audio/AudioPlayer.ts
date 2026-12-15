import { Platform } from 'react-native';
import { WebAudioPlayer } from './AudioPlayer.web';
import { NativeAudioPlayer } from './AudioPlayer.native';

export interface AudioPlayerCallbacks {
  onPlaybackStateChange?: (state: 'idle' | 'speaking') => void;
  onVolumeChange?: (volume: number) => void;
  onError?: (error: Error) => void;
  /** Diagnostic events (stuck playlist, player errors) for the session timeline. */
  onDiagnostic?: (event: string, detail?: string) => void;
  /** Skip re-applying setAudioModeAsync (used on reconnect so audio session is configured once per call). */
  skipAudioModeSetup?: boolean;
}

export interface IAudioPlayer {
  init(callbacks?: AudioPlayerCallbacks): Promise<void>;
  resume(): Promise<void>;
  playPcmChunk(base64Pcm: string): void;
  playFloat32Chunk?(samples: Float32Array): void;
  /** 24 kHz 16-bit PCM (e.g. decoded ADPCM downlink); avoids a base64 round trip. */
  playPcm16Chunk?(pcm: Int16Array): void;
  setJitterBuffer?(targetMs: number): void;
  setPlaybackRate?(rate: number): void;
  flush(): void;
  clear(): void; // Barge-in instant interruption
  stop(): Promise<void>;
  isPlaying(): boolean;
  /** Maya's loudness at this exact moment of playback (RMS), for voice-synced visuals. */
  getOutputLevel?(): number;
  /** Seconds of handed-over audio not yet heard (native only; drives caption sync). */
  getPendingSec?(): number;
}

export const createAudioPlayer = (): IAudioPlayer => {
  return Platform.OS === 'web' ? new WebAudioPlayer() : new NativeAudioPlayer();
};
