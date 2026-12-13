import { describe, expect, it } from 'vitest';
import { signToken, verifyToken } from './link-token.js';

const now = new Date('2026-12-13T10:00:00Z');
const nowS = Math.floor(now.getTime() / 1000);

describe('link tokens', () => {
  it('round-trips a payload', () => {
    const t = signToken('secret', { u: 'u1', p: 'unsub', c: 'progress' });
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(verifyToken('secret', t, now)).toEqual({ u: 'u1', p: 'unsub', c: 'progress' });
  });

  it('rejects a changed payload', () => {
    const t = signToken('secret', { u: 'u1', p: 'unsub', c: 'progress' });
    const [, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'u2', p: 'unsub', c: 'progress' })).toString('base64url');
    expect(verifyToken('secret', `${forged}.${sig}`, now)).toBeNull();
  });

  it('rejects a token made with another secret', () => {
    expect(verifyToken('secret', signToken('other', { u: 'u1', p: 'confirm', h: 'abc' }), now)).toBeNull();
  });

  it('rejects an expired token and accepts one still in date', () => {
    expect(verifyToken('secret', signToken('secret', { u: 'u1', p: 'confirm', h: 'abc', exp: nowS - 1 }), now)).toBeNull();
    expect(verifyToken('secret', signToken('secret', { u: 'u1', p: 'confirm', h: 'abc', exp: nowS + 60 }), now)).toMatchObject({ u: 'u1' });
  });

  it.each(['', 'abc', 'a.b.c', '!!!.???', `${Buffer.from('not json').toString('base64url')}.x`])('returns null for malformed token %j', (t) => {
    expect(verifyToken('secret', t, now)).toBeNull();
  });

  it('rejects a payload of the wrong shape even when signed', () => {
    const body = Buffer.from(JSON.stringify({ x: 1 })).toString('base64url');
    const t = signToken('secret', { u: 'u1', p: 'unsub' });
    const sig = t.split('.')[1];
    expect(verifyToken('secret', `${body}.${sig}`, now)).toBeNull();
  });
});
