/**
 * Native (iOS/Android app) version of web-audio-session.web.ts. The native audio stack has no
 * tap-to-unlock rule, so these are no-ops and audio always counts as running.
 */

export function getSharedAudioContext(): AudioContext | null {
  return null;
}

export function primeAudioFromGesture(): void {}

export function isAudioRunning(): boolean {
  return true;
}

export function getAudioContextState(): string {
  return 'native';
}

export async function resumeAudio(): Promise<boolean> {
  return true;
}

export function onAudioRunningChange(_listener: (running: boolean) => void): () => void {
  return () => {};
}

export function ensureWorkletModule(_c: AudioContext, _url: string): Promise<void> {
  return Promise.resolve();
}
