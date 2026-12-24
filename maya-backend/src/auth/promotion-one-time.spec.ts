import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';
import { offerMarkerHash } from '../billing/offer-markers.js';

const SECRET = 'test-secret-not-real';
const PHONE = '+94770000123';

/** promotion_claims: none on this (new) account. offer_usage_markers: what `markers` says. */
function setup(markers: Array<{ phone_hash: string; offer: string }>) {
  const db = {
    from(table: string) {
      const filters: Record<string, any> = {};
      const answer = () => {
        if (table === 'offer_usage_markers') {
          return Promise.resolve({
            data: markers.filter((m) => m.phone_hash === filters.phone_hash && m.offer === filters.offer),
            error: null,
          });
        }
        if (table === 'promotion_claims') return Promise.resolve({ data: [], error: null });
        return Promise.resolve({ data: null, error: null });
      };
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => ((filters[c] = v), q),
        limit: () => answer(),
        maybeSingle: () => answer(),
        single: () => answer(),
        then: (res: any, rej: any) => answer().then(res, rej),
      };
      return q;
    },
  };
  const config = { get: (k: string) => (k === 'OFFER_MARKER_SECRET' ? SECRET : k === 'SUPABASE_URL' ? 'https://placeholder.supabase.co' : 'placeholder-key') };
  const svc = new AuthService(config as any, {} as any, {} as any, {} as any);
  (svc as any).supabase = db;
  vi.spyOn(svc, 'getProfile').mockResolvedValue({ id: 'new-account', phone_number: PHONE, plan_tier: 'starter', plan_status: 'active' } as any);
  return svc;
}

describe('a promotion stays one-time across account deletion', () => {
  const usedBefore = [{ phone_hash: offerMarkerHash(SECRET, PHONE)!, offer: 'promo:pro-pass-dec' }];

  it('eligibility: a number that claimed it on a deleted account cannot claim it again', async () => {
    const res = await setup(usedBefore).checkPromotionEligibility('new-account', 'PRO-PASS-DEC');
    expect(res).toMatchObject({ available: false, alreadyClaimed: true, reason: 'already_claimed' });
  });

  it('claim: the same number is told it already claimed it', async () => {
    const res: any = await setup(usedBefore).claimPromotion('new-account', 'pro-pass-dec');
    expect(res).toMatchObject({ alreadyClaimed: true });
  });

  it('a different promotion is not blocked by that marker', async () => {
    const res: any = await setup(usedBefore).checkPromotionEligibility('new-account', 'new-year-27');
    expect(res.reason).not.toBe('already_claimed');
  });
});
