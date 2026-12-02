import { writeCacheAudioFile } from '@/utils/cache-audio-file';

/**
 * Converts raw 16-bit PCM chunks to a playable WAV URL: a blob: URL on web, a file:// URL in the
 * app cache on Android/iOS (React Native cannot build Blobs from bytes). Returns '' on failure.
 */
export function createWavBlobUrlFromPcm(
  chunks: ArrayBuffer[],
  sampleRate: number = 16000,
  numChannels: number = 1
): string {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }
  if (totalLength === 0) return '';

  const wav = new Uint8Array(44 + totalLength);
  const view = new DataView(wav.buffer);
  const writeString = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) wav[off + i] = str.charCodeAt(i);
  };

  const byteRate = sampleRate * numChannels * 2;
  const blockAlign = numChannels * 2;

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + totalLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16 bits per sample
  writeString(36, 'data');
  view.setUint32(40, totalLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    wav.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }

  return writeCacheAudioFile(wav, 'user-turn', 'wav') ?? '';
}
