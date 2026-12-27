import { describe, expect, it, vi } from 'vitest';
import {
  INTRO_OFFER,
  hasUsedOffer,
  offerMarkerHash,
  promoOffer,
  recordUsedOffers,
} from './offer-markers.js';

const SECRET = 'test-secret-not-real';

/** Minimal chainable fake of the Supabase client for one table. */
function fakeDb(selectResult: { data: any; error: any } = { data: [], error: null }) {
  const calls: Array<[string, any]> = [];
  const q: any = {
    select: (c: string) => (calls.push(['select', c]), q),
    eq: (c: string, v: any) => (calls.push(['eq', [c, v]]), q),
    limit: (n: number) => (calls.push(['limit', n]), Promise.resolve(selectResult)),
    upsert: (rows: any, opts: any) => (calls.push(['upsert', { rows, opts }]), Promise.resolve({ error: null })),
  };
  const db: any = { from: vi.fn((t: string) => (calls.push(['from', t]), q)) };
  return { db, calls };
}

describe('offerMarkerHash', () => {
  it('is the same for every way of writing one Sri Lankan number', () => {
    const h = offerMarkerHash(SECRET, '+94770000123');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(offerMarkerHash(SECRET, '94770000123')).toBe(h);
    expect(offerMarkerHash(SECRET, '0770000123')).toBe(h);
    expect(offerMarkerHash(SECRET, '+94 77 000 0123')).toBe(h);
  });

  it('never contains the number, and differs per number and per secret', () => {
    const h = offerMarkerHash(SECRET, '+94770000123')!;
    expect(h).not.toContain('770000123');
    expect(offerMarkerHash(SECRET, '+94770000124')).not.toBe(h);
    expect(offerMarkerHash('another-secret', '+94770000123')).not.toBe(h);
  });

  it('gives nothing without a secret or a real number (callers then skip markers)', () => {
    expect(offerMarkerHash('', '+94770000123')).toBeNull();
    expect(offerMarkerHash(undefined, '+94770000123')).toBeNull();
    expect(offerMarkerHash(SECRET, '')).toBeNull();
    expect(offerMarkerHash(SECRET, '12345')).toBeNull();
  });
});

describe('offer names', () => {
  it('promo codes are matched without case or spaces', () => {
    expect(promoOffer(' Pro-Pass-DEC ')).toBe('promo:pro-pass-dec');
    expect(INTRO_OFFER).toBe('intro_offer');
  });
});

describe('hasUsedOffer', () => {
  it('looks the number up by its hash, never by the number', async () => {
    const { db, calls } = fakeDb({ data: [{ offer: INTRO_OFFER }], error: null });
    expect(await hasUsedOffer(db, SECRET, '+94770000123', INTRO_OFFER)).toBe(true);
    expect(calls).toContainEqual(['from', 'offer_usage_markers']);
    expect(calls).toContainEqual(['eq', ['phone_hash', offerMarkerHash(SECRET, '+94770000123')]]);
    expect(calls).toContainEqual(['eq', ['offer', INTRO_OFFER]]);
    expect(JSON.stringify(calls)).not.toContain('770000123');
  });

  it('is false when there is no marker, no secret, or the lookup fails', async () => {
    expect(await hasUsedOffer(fakeDb({ data: [], error: null }).db, SECRET, '+94770000123', INTRO_OFFER)).toBe(false);
    const none = fakeDb({ data: [{ offer: INTRO_OFFER }], error: null });
    expect(await hasUsedOffer(none.db, undefined, '+94770000123', INTRO_OFFER)).toBe(false);
    expect(none.db.from).not.toHaveBeenCalled();
    expect(await hasUsedOffer(fakeDb({ data: null, error: { message: 'no table' } }).db, SECRET, '+94770000123', INTRO_OFFER)).toBe(false);
  });
});

describe('recordUsedOffers', () => {
  it('writes one hashed row per offer and ignores ones already there', async () => {
    const { db, calls } = fakeDb();
    const n = await recordUsedOffers(db, SECRET, '0770000123', [INTRO_OFFER, promoOffer('PASS1'), INTRO_OFFER]);
    expect(n).toBe(2);
    const up = calls.find((c) => c[0] === 'upsert')![1];
    const hash = offerMarkerHash(SECRET, '+94770000123');
    expect(up.rows).toEqual([
      { phone_hash: hash, offer: INTRO_OFFER },
      { phone_hash: hash, offer: 'promo:pass1' },
    ]);
    expect(up.opts).toMatchObject({ onConflict: 'phone_hash,offer', ignoreDuplicates: true });
  });

  it('writes nothing without a secret or offers', async () => {
    const a = fakeDb();
    expect(await recordUsedOffers(a.db, undefined, '+94770000123', [INTRO_OFFER])).toBe(0);
    expect(await recordUsedOffers(a.db, SECRET, '+94770000123', [])).toBe(0);
    expect(a.db.from).not.toHaveBeenCalled();
  });
});
