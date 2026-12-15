import { describe, it, expect, vi } from 'vitest';
import { createVadGate, CLIENT_SILENCE_MS, chunkDurationMs } from './vad-gate';

const SAMPLES_PER_MS = 16; // 16 kHz mono

/** A PCM16 chunk whose RMS is about `level` (0..1). */
function chunk(ms: number, level: number): ArrayBuffer {
  const samples = new Int16Array(ms * SAMPLES_PER_MS);
  const value = Math.round(level * 32767);
  for (let i = 0; i < samples.length; i++) samples[i] = i % 2 === 0 ? value : -value;
  return samples.buffer;
}

function setup(chunkMs = 80) {
  const events: string[] = [];
  const sent: ArrayBuffer[] = [];
  let outputPlaying = false;
  const gate = createVadGate({
    preRollMs: 320,
    goodMultiplier: 2.2,
    callbacks: {
      onAudioData: (c) => sent.push(c),
      onVoiceStart: () => events.push('start'),
      onVoiceEnd: () => events.push('end'),
      onUserSpeechDetected: vi.fn(),
      onVolumeChange: vi.fn(),
      isOutputPlaying: () => outputPlaying,
    },
  });
  const feed = (totalMs: number, level: number) => {
    for (let t = 0; t < totalMs; t += chunkMs) gate.process(chunk(chunkMs, level));
  };
  return { gate, events, sent, feed, setOutputPlaying: (v: boolean) => (outputPlaying = v) };
}

const SPEECH = 0.12;
const SILENCE = 0.0;

describe('vad-gate', () => {
  it('measures chunk duration from its size', () => {
    expect(chunkDurationMs(chunk(80, 0))).toBe(80);
    expect(chunkDurationMs(chunk(100, 0))).toBe(100);
  });

  it('does not end the turn on a pause shorter than the silence window', () => {
    const { events, feed } = setup();
    feed(800, SPEECH);
    feed(CLIENT_SILENCE_MS - 160, SILENCE);
    feed(800, SPEECH);
    expect(events).toEqual(['start']);
  });

  it('ends the turn once silence reaches the window', () => {
    const { events, feed } = setup();
    feed(800, SPEECH);
    feed(CLIENT_SILENCE_MS + 80, SILENCE);
    expect(events).toEqual(['start', 'end']);
  });

  it('counts silence in milliseconds, so 100 ms native chunks behave like 80 ms web chunks', () => {
    const web = setup(80);
    const native = setup(100);
    for (const s of [web, native]) {
      s.feed(1000, SPEECH);
      s.feed(CLIENT_SILENCE_MS - 200, SILENCE);
    }
    expect(web.events).toEqual(['start']);
    expect(native.events).toEqual(['start']);
    for (const s of [web, native]) s.feed(400, SILENCE);
    expect(web.events).toEqual(['start', 'end']);
    expect(native.events).toEqual(['start', 'end']);
  });

  it('ignores a single quiet click', () => {
    const { events, feed } = setup();
    feed(80, 0.03);
    feed(1000, SILENCE);
    expect(events).toEqual([]);
  });

  it('sends the pre-roll before the first speech chunk so first syllables are kept', () => {
    const { sent, feed } = setup();
    feed(400, SILENCE);
    feed(160, SPEECH);
    // 4 pre-roll chunks (320 ms) + 2 onset chunks
    expect(sent.length).toBe(6);
  });

  it('ends an open turn and stays quiet while Maya is speaking', () => {
    const { events, sent, feed, setOutputPlaying } = setup();
    feed(400, SPEECH);
    setOutputPlaying(true);
    const before = sent.length;
    feed(400, SPEECH);
    expect(events).toEqual(['start', 'end']);
    expect(sent.length).toBe(before);
  });

  it('does not let Maya speaker echo raise noiseFloor and block subsequent normal speech', () => {
    const { events, feed, setOutputPlaying } = setup(100);
    // Long speaker echo while Maya is talking (RMS 0.04 would raise noiseFloor to ~0.032 -> threshold ~0.07)
    setOutputPlaying(true);
    feed(10000, 0.04);
    setOutputPlaying(false);
    // Normal-volume learner speech (RMS 0.035) should still trigger voice start
    feed(300, 0.035);
    expect(events).toEqual(['start']);
  });
});
