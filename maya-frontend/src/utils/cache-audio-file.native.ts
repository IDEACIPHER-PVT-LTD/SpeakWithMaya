import { Directory, File, Paths } from 'expo-file-system';

/**
 * Native: React Native cannot build a Blob from bytes ("Creating blobs from 'ArrayBuffer' and
 * 'ArrayBufferView' are not supported"), so audio bytes are written to a file in the app cache and
 * played from its file:// URI. Files live in one folder that is cleared on the first write of each
 * app run, so they never pile up (the OS may also purge the cache under storage pressure).
 */
const FOLDER = 'maya-audio';
let folder: Directory | null = null;
let seq = 0;

function audioFolder(): Directory {
  if (folder) return folder;
  const dir = new Directory(Paths.cache, FOLDER);
  try {
    if (dir.exists) dir.delete(); // files from a previous app run
  } catch {}
  dir.create({ idempotent: true });
  folder = dir;
  return dir;
}

/** Deletes a file written by this module (ignores anything outside the audio cache folder). */
export function deleteCacheAudioFile(uri: string): void {
  if (!uri.startsWith('file:') || !uri.includes(`/${FOLDER}/`)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {}
}

/**
 * Writes base64 data straight to a cache file: decoded natively, no per-byte loop on the JS thread
 * (that loop stuttered JS-driven animations while TTS clips were prefetching).
 */
export function writeCacheAudioFileBase64(base64: string, prefix: string, extension: string): string | null {
  try {
    const file = new File(audioFolder(), `${prefix}-${Date.now().toString(36)}-${seq++}.${extension}`);
    file.create({ overwrite: true });
    file.write(base64, { encoding: 'base64' });
    return file.uri;
  } catch (err) {
    console.warn('[cache-audio-file] Could not write audio file:', err);
    return null;
  }
}

/** Writes `bytes` to a new cache file and returns its file:// URI (null if writing failed). */
export function writeCacheAudioFile(bytes: Uint8Array, prefix: string, extension: string): string | null {
  try {
    const file = new File(audioFolder(), `${prefix}-${Date.now().toString(36)}-${seq++}.${extension}`);
    file.create({ overwrite: true });
    file.write(bytes);
    return file.uri;
  } catch (err) {
    console.warn('[cache-audio-file] Could not write audio file:', err);
    return null;
  }
}
