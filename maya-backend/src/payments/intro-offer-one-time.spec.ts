import { describe, expect, it } from 'vitest';
import { PayHereService } from './payhere.service.js';
import { offerMarkerHash } from '../billing/offer-markers.js';

const SECRET = 'test-secret-not-real';
const PHONE = '+94770000123';

/** A brand-new account (no intro used, no paid subscription) on a number that may have a marker. */
function serviceWith(markers: Array<{ phone_hash: string; offer: string }>, secret: string | null = SECRET) {
  const config: any = {
    get: (k: string) =>
      k === 'OFFER_MARKER_SECRET' ? secret ?? undefined : k === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'placeholder-key',
  };
  const svc = new PayHereService(config) as any;
  svc.supabase = {
    from(table: string) {
      const filters: Record<string, any> = {};
      const answer = () => {
        if (table === 'profiles') {
          return Promise.resolve({ data: { phone_number: PHONE, intro_offer_used_at: null, migrated_from_plan: null }, error: null });
        }
        if (table === 'offer_usage_markers') {
          return Promise.resolve({
            data: markers.filter((m) => m.phone_hash === filters.phone_hash && m.offer === filters.offer),
            error: null,
          });
        }
        return Promise.resolve({ data: [], error: null });
      };
      const q: any = {
        select: () => q,
        eq: (c: string, v: any) => ((filters[c] = v), q),
        gt: () => q,
        limit: () => answer(),
        maybeSingle: () => answer(),
      };
      return q;
    },
  };
  return svc as PayHereService;
}

describe('the intro price stays one-time across account deletion', () => {
  it('a new number gets the intro price', async () => {
    expect(await serviceWith([]).isIntroOfferAvailable('new-account')).toBe(true);
  });

  it('a number that used it on a deleted account does not', async () => {
    const markers = [{ phone_hash: offerMarkerHash(SECRET, PHONE)!, offer: 'intro_offer' }];
    expect(await serviceWith(markers).isIntroOfferAvailable('new-account')).toBe(false);
  });

  it('without the secret the marker cannot be checked, and the offer behaves as before', async () => {
    const markers = [{ phone_hash: offerMarkerHash(SECRET, PHONE)!, offer: 'intro_offer' }];
    expect(await serviceWith(markers, null).isIntroOfferAvailable('new-account')).toBe(true);
  });
});
