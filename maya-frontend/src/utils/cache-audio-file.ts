/** Web: frees a Blob URL made by this module. */
export function deleteCacheAudioFile(uri: string): void {
  if (uri.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(uri);
    } catch {}
  }
}

/** Web: decode base64 to bytes and make a Blob URL. */
export function writeCacheAudioFileBase64(base64: string, prefix: string, extension: string): string | null {
  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return writeCacheAudioFile(bytes, prefix, extension);
  } catch {
    return null;
  }
}

/**
 * Web: Blob URLs work, so nothing is written to disk. See cache-audio-file.native.ts for the
 * native file-based version.
 */
export function writeCacheAudioFile(bytes: Uint8Array, _prefix: string, extension: string): string | null {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return null;
  try {
    const type = extension === 'webm' ? 'audio/webm' : extension === 'wav' ? 'audio/wav' : 'application/octet-stream';
    // Copy into a plain ArrayBuffer-backed view so the Blob constructor accepts it on every browser
    return URL.createObjectURL(new Blob([bytes.slice()], { type }));
  } catch (err) {
    console.warn('[cache-audio-file] Could not create blob URL:', err);
    return null;
  }
}
