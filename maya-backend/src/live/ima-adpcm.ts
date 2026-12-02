/**
 * IMA ADPCM codec for the live-session audio link (native mobile clients).
 *
 * KEEP IDENTICAL: this file is duplicated byte-for-byte at
 *   maya-backend/src/live/ima-adpcm.ts
 *   maya-frontend/src/services/audio/ima-adpcm.ts
 * and ima-adpcm.spec.ts fails if they differ.
 *
 * Why: Opus on the phone runs as asm.js on the JS thread and is far too slow on Hermes.
 * IMA ADPCM is 4 bits/sample (4x smaller than 16-bit PCM) with a few integer operations per
 * sample, so it is cheap in plain JS. Interim low-bandwidth mode until the WebRTC transport.
 *
 * Frame layout (little endian), self-contained so any frame decodes on its own:
 *   0..3   magic 'IMA1'
 *   4..5   int16  predictor (encoder state at frame start)
 *   6      uint8  step index (encoder state at frame start)
 *   7      uint8  reserved (0)
 *   8..11  uint32 sample count
 *   12..   4-bit codes, two per byte, low nibble first
 * The sample rate is implied by direction: uplink (mic) 16 kHz, downlink (Maya) 24 kHz.
 */

export const IMA_ADPCM_MAGIC = [0x49, 0x4d, 0x41, 0x31]; // 'IMA1'
export const IMA_ADPCM_HEADER_BYTES = 12;

const INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];

const STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107,
  118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
  6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
  32767,
];

export interface ImaAdpcmState {
  predictor: number;
  index: number;
}

export function createImaAdpcmState(): ImaAdpcmState {
  return { predictor: 0, index: 0 };
}

/** True if `bytes` starts with the 'IMA1' magic and is long enough to hold a header. */
export function isImaAdpcmFrame(bytes: Uint8Array): boolean {
  return (
    bytes.length >= IMA_ADPCM_HEADER_BYTES &&
    bytes[0] === IMA_ADPCM_MAGIC[0] &&
    bytes[1] === IMA_ADPCM_MAGIC[1] &&
    bytes[2] === IMA_ADPCM_MAGIC[2] &&
    bytes[3] === IMA_ADPCM_MAGIC[3]
  );
}

/** Encodes 16-bit PCM into one self-contained frame. Updates `state` so the next frame continues smoothly. */
export function encodeImaAdpcm(samples: Int16Array, state: ImaAdpcmState): Uint8Array {
  const n = samples.length;
  const out = new Uint8Array(IMA_ADPCM_HEADER_BYTES + ((n + 1) >> 1));
  const view = new DataView(out.buffer);
  out.set(IMA_ADPCM_MAGIC, 0);
  view.setInt16(4, state.predictor, true);
  out[6] = state.index;
  out[7] = 0;
  view.setUint32(8, n, true);

  let predictor = state.predictor;
  let index = state.index;
  for (let i = 0; i < n; i++) {
    const step = STEP_TABLE[index];
    let diff = samples[i] - predictor;
    let code = 0;
    if (diff < 0) {
      code = 8;
      diff = -diff;
    }
    // Quantize, and rebuild the decoder's prediction exactly so encoder and decoder stay in step
    let delta = step >> 3;
    if (diff >= step) {
      code |= 4;
      diff -= step;
      delta += step;
    }
    if (diff >= step >> 1) {
      code |= 2;
      diff -= step >> 1;
      delta += step >> 1;
    }
    if (diff >= step >> 2) {
      code |= 1;
      delta += step >> 2;
    }
    predictor += code & 8 ? -delta : delta;
    if (predictor > 32767) predictor = 32767;
    else if (predictor < -32768) predictor = -32768;
    index += INDEX_TABLE[code];
    if (index < 0) index = 0;
    else if (index > 88) index = 88;

    const byteIdx = IMA_ADPCM_HEADER_BYTES + (i >> 1);
    if (i & 1) out[byteIdx] |= code << 4;
    else out[byteIdx] = code;
  }
  state.predictor = predictor;
  state.index = index;
  return out;
}

/** Decodes one frame back to 16-bit PCM. Returns null if the frame is malformed. */
export function decodeImaAdpcm(frame: Uint8Array): Int16Array | null {
  if (!isImaAdpcmFrame(frame)) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let predictor = view.getInt16(4, true);
  let index = frame[6];
  const n = view.getUint32(8, true);
  if (index > 88 || IMA_ADPCM_HEADER_BYTES + ((n + 1) >> 1) > frame.length) return null;

  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const byte = frame[IMA_ADPCM_HEADER_BYTES + (i >> 1)];
    const code = i & 1 ? byte >> 4 : byte & 0x0f;
    const step = STEP_TABLE[index];
    let delta = step >> 3;
    if (code & 4) delta += step;
    if (code & 2) delta += step >> 1;
    if (code & 1) delta += step >> 2;
    predictor += code & 8 ? -delta : delta;
    if (predictor > 32767) predictor = 32767;
    else if (predictor < -32768) predictor = -32768;
    index += INDEX_TABLE[code];
    if (index < 0) index = 0;
    else if (index > 88) index = 88;
    out[i] = predictor;
  }
  return out;
}

/** Little-endian 16-bit PCM bytes to Int16Array (copies, so unaligned input such as pooled Buffers is safe). */
export function pcmBytesToInt16(bytes: Uint8Array): Int16Array {
  const n = bytes.length >> 1;
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const v = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    out[i] = v >= 0x8000 ? v - 0x10000 : v;
  }
  return out;
}
