import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createImaAdpcmState,
  decodeImaAdpcm,
  encodeImaAdpcm,
  isImaAdpcmFrame,
  pcmBytesToInt16,
  IMA_ADPCM_HEADER_BYTES,
} from './ima-adpcm.js';

/** Deterministic speech-like test signal: two tones + a decaying envelope. */
function signal(n: number, rate: number): Int16Array {
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3 * t);
    out[i] = Math.round(env * (9000 * Math.sin(2 * Math.PI * 220 * t) + 4000 * Math.sin(2 * Math.PI * 1300 * t)));
  }
  return out;
}

/** Signal-to-noise ratio in dB between original and decoded audio. */
function snrDb(a: Int16Array, b: Int16Array): number {
  let sig = 0;
  let noise = 0;
  for (let i = 0; i < a.length; i++) {
    sig += a[i] * a[i];
    noise += (a[i] - b[i]) ** 2;
  }
  return 10 * Math.log10(sig / Math.max(1, noise));
}

describe('IMA ADPCM codec', () => {
  it('compresses 16-bit PCM 4:1 (plus a 12-byte header)', () => {
    const pcm = signal(24000, 24000);
    const frame = encodeImaAdpcm(pcm, createImaAdpcmState());
    expect(frame.length).toBe(IMA_ADPCM_HEADER_BYTES + 12000);
    expect(isImaAdpcmFrame(frame)).toBe(true);
  });

  it('round-trips speech-like audio with good quality (> 20 dB SNR)', () => {
    const pcm = signal(16000, 16000);
    const decoded = decodeImaAdpcm(encodeImaAdpcm(pcm, createImaAdpcmState()))!;
    expect(decoded.length).toBe(pcm.length);
    expect(snrDb(pcm, decoded)).toBeGreaterThan(20);
  });

  it('continues across frames: each frame decodes on its own and joins seamlessly', () => {
    const pcm = signal(4801, 24000); // odd length: last frame has a half-filled byte
    const state = createImaAdpcmState();
    const whole = decodeImaAdpcm(encodeImaAdpcm(pcm, createImaAdpcmState()))!;
    const parts: Int16Array[] = [];
    for (let off = 0; off < pcm.length; off += 1000) {
      parts.push(decodeImaAdpcm(encodeImaAdpcm(pcm.subarray(off, off + 1000), state))!);
    }
    const joined = new Int16Array(pcm.length);
    let pos = 0;
    for (const p of parts) {
      joined.set(p, pos);
      pos += p.length;
    }
    expect(Array.from(joined)).toEqual(Array.from(whole));
  });

  it('handles silence, full-scale and empty input without overflow', () => {
    for (const pcm of [new Int16Array(500), new Int16Array(500).fill(32767), new Int16Array(500).fill(-32768), new Int16Array(0)]) {
      const decoded = decodeImaAdpcm(encodeImaAdpcm(pcm, createImaAdpcmState()))!;
      expect(decoded.length).toBe(pcm.length);
      for (const v of decoded) {
        expect(v).toBeGreaterThanOrEqual(-32768);
        expect(v).toBeLessThanOrEqual(32767);
      }
    }
  });

  it('rejects malformed frames', () => {
    const good = encodeImaAdpcm(signal(100, 16000), createImaAdpcmState());
    expect(decodeImaAdpcm(new Uint8Array([1, 2, 3]))).toBeNull(); // too short
    expect(decodeImaAdpcm(Uint8Array.from([0x4f, 0x50, 0x55, 0x31, ...good.subarray(4)]))).toBeNull(); // 'OPU1'
    expect(decodeImaAdpcm(good.subarray(0, good.length - 10))).toBeNull(); // truncated
    const badIndex = good.slice();
    badIndex[6] = 200;
    expect(decodeImaAdpcm(badIndex)).toBeNull();
  });

  it('decodes frames that sit at an odd offset inside a larger buffer (pooled Node Buffers)', () => {
    const frame = encodeImaAdpcm(signal(300, 16000), createImaAdpcmState());
    const host = Buffer.alloc(frame.length + 1);
    host.set(frame, 1);
    const view = host.subarray(1);
    expect(Array.from(decodeImaAdpcm(view)!)).toEqual(Array.from(decodeImaAdpcm(frame)!));
  });

  it('pcmBytesToInt16 reads little-endian samples from unaligned buffers', () => {
    const host = Buffer.alloc(7);
    host.writeInt16LE(-2, 1);
    host.writeInt16LE(1234, 3);
    host.writeInt16LE(-32768, 5);
    expect(Array.from(pcmBytesToInt16(host.subarray(1)))).toEqual([-2, 1234, -32768]);
  });

  it('frontend copy is identical to this file', () => {
    const backend = resolve(__dirname, 'ima-adpcm.ts');
    const frontend = resolve(__dirname, '../../../maya-frontend/src/services/audio/ima-adpcm.ts');
    if (!existsSync(frontend)) return; // backend-only checkout (e.g. Docker build)
    expect(readFileSync(frontend, 'utf8').replace(/\r\n/g, '\n')).toBe(readFileSync(backend, 'utf8').replace(/\r\n/g, '\n'));
  });
});
