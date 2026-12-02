import { describe, it, expect } from 'vitest';
import { LiveGateway } from './live.gateway.js';
import { createImaAdpcmState, decodeImaAdpcm, encodeImaAdpcm } from './ima-adpcm.js';

// sendAdpcmAudio / decodeUplinkAdpcm are private; exercise them on a bare prototype instance
// with safeSendToClient stubbed, so no Nest wiring or sockets are needed.
function harness() {
  const sent: Array<string | Buffer> = [];
  const logs: string[] = [];
  const gw: any = Object.create(LiveGateway.prototype);
  gw.safeSendToClient = (_state: any, payload: string | Buffer) => sent.push(payload);
  gw.addSessionLog = (_state: any, event: string) => logs.push(event);
  const state: any = { supportsAdpcm: true, adpcmEncState: createImaAdpcmState(), uplinkAdpcm: true };
  return { gw, state, sent, logs };
}

function tone(n: number): Buffer {
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 24000)), i * 2);
  return buf;
}

describe('LiveGateway ADPCM link (native clients)', () => {
  it('sends Maya audio as one binary ADPCM frame per Gemini chunk, ~4x smaller than PCM', () => {
    const { gw, state, sent } = harness();
    const pcm = tone(4800); // 200 ms @ 24 kHz = 9600 bytes
    gw.sendAdpcmAudio(state, pcm);
    expect(sent).toHaveLength(1);
    expect(Buffer.isBuffer(sent[0])).toBe(true);
    const frame = sent[0] as Buffer;
    expect(frame.length).toBe(12 + 2400);
    expect(decodeImaAdpcm(frame)!.length).toBe(4800);
  });

  it('keeps encoder state across chunks so consecutive frames join smoothly', () => {
    const { gw, state, sent } = harness();
    const pcm = tone(2000);
    gw.sendAdpcmAudio(state, pcm.subarray(0, 2000));
    gw.sendAdpcmAudio(state, pcm.subarray(2000));
    const reference = decodeImaAdpcm(encodeImaAdpcm(
      new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length)),
      createImaAdpcmState(),
    ))!;
    const joined = [...decodeImaAdpcm(sent[0] as Buffer)!, ...decodeImaAdpcm(sent[1] as Buffer)!];
    expect(joined).toEqual(Array.from(reference));
  });

  it('handles PCM chunks at odd byte offsets (pooled base64 Buffers)', () => {
    const { gw, state, sent } = harness();
    const pcm = tone(100);
    const host = Buffer.alloc(pcm.length + 1);
    pcm.copy(host, 1);
    gw.sendAdpcmAudio(state, host.subarray(1));
    expect(decodeImaAdpcm(sent[0] as Buffer)!.length).toBe(100);
  });

  it('decodes mic ADPCM frames back to 16 kHz PCM16 for Gemini', () => {
    const { gw, state } = harness();
    const mic = new Int16Array(1600).map((_, i) => Math.round(6000 * Math.sin((2 * Math.PI * 300 * i) / 16000)));
    const frame = Buffer.from(encodeImaAdpcm(mic, createImaAdpcmState()));
    const pcm: Buffer = gw.decodeUplinkAdpcm(state, frame);
    expect(pcm.length).toBe(3200);
    expect(pcm.readInt16LE(0)).toBe(decodeImaAdpcm(frame)![0]);
  });

  it('drops and logs malformed mic frames instead of forwarding garbage', () => {
    const { gw, state, logs } = harness();
    const frame = Buffer.from(encodeImaAdpcm(new Int16Array(100), createImaAdpcmState()));
    expect(gw.decodeUplinkAdpcm(state, frame.subarray(0, 20))).toBeNull();
    expect(logs).toContain('uplink_adpcm_decode_error');
  });
});
