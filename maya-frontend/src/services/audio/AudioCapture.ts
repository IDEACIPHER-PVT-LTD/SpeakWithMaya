import { Platform } from 'react-native';
import { WebAudioCapture } from './AudioCapture.web';
import { NativeAudioCapture } from './AudioCapture.native';

export interface AudioCaptureCallbacks {
  onAudioData: (pcm16Chunk: ArrayBuffer) => void;
  onVolumeChange?: (volume: number) => void;
  onVoiceStart?: () => void;
  onVoiceEnd?: () => void;
  onMuteStateChange?: (isMuted: boolean) => void;
  onUserSpeechDetected?: () => void;
  onError?: (error: Error) => void;
  onDiagnostic?: (event: string, detail?: string) => void;
  isOutputPlaying?: () => boolean;
}

export interface IAudioCapture {
  start(callbacks: AudioCaptureCallbacks): Promise<void>;
  stop(): Promise<void>;
  isRecording(): boolean;
  setNetworkQuality?(quality: 'good' | 'fair' | 'poor'): void;
  setPassthrough?(enabled: boolean): void;
}

export const createAudioCapture = (): IAudioCapture => {
  return Platform.OS === 'web' ? new WebAudioCapture() : new NativeAudioCapture();
};
