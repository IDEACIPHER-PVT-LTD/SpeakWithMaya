import { describe, expect, it } from 'vitest';
import { AuthService } from './auth.service.js';
import { isNewAddress } from './email-address-change.js';

describe('isNewAddress', () => {
  it('is true for a first address and for a different one', () => {
    expect(isNewAddress(null, 'a@x.com')).toBe(true);
    expect(isNewAddress('a@x.com', 'b@x.com')).toBe(true);
  });
  it('ignores case and spaces, blanks and invalid addresses', () => {
    expect(isNewAddress('A@X.com', ' a@x.com ')).toBe(false);
    expect(isNewAddress('a@x.com', '')).toBe(false);
    expect(isNewAddress(null, 'not-an-address')).toBe(false);
  });
});

/** Chainable Supabase fake: answers selects with the stored profile, applies updates to it. */
function fakeDb(profile: Record<string, any>) {
  const ops: string[] = [];
  return {
    ops,
    from() {
      let op = 'select';
      let payload: any;
      const answer = () => {
        if (op === 'list') return Promise.resolve({ data: [], error: null });
        if (op === 'update') Object.assign(profile, payload);
        return Promise.resolve({ data: { ...profile }, error: null });
      };
      const q: any = {
        select: () => q,
        update: (p: any) => ((op = 'update'), (payload = p), q),
        eq: () => q,
        ilike: () => ((op = 'list'), q),
        limit: () => q,
        single: () => (ops.push(op), answer()),
        maybeSingle: () => (ops.push(op), answer()),
        then: (res: any, rej: any) => (ops.push(op), answer()).then(res, rej),
      };
      return q;
    },
  };
}

function setup(profile: Record<string, any>) {
  const config = { get: (k: string) => (k === 'SUPABASE_URL' ? 'https://placeholder.supabase.co' : 'placeholder-key') };
  const changed: [string, string][] = [];
  const email = { addressChanged: async (u: string, e: string) => void changed.push([u, e]) };
  // A learner who finished onboarding (the welcome email waits for that: onboarding-completion.spec)
  profile.onboarding_completed_at ??= '2026-11-01T00:00:00Z';
  const svc = new AuthService(config as any, {} as any, {} as any, {} as any, undefined, undefined, email as any);
  const db = fakeDb(profile);
  (svc as any).supabase = db;
  return { svc, changed, db };
}

describe('AuthService address changes', () => {
  it('a learner who changes their email gets the welcome email at the new address', async () => {
    const { svc, changed } = setup({ id: 'u1', email: 'old@x.com' });
    await svc.savePreferences('u1', { email: 'New@X.com ' } as any);
    expect(changed).toEqual([['u1', 'new@x.com']]);
  });

  it('saving the same address, or saving without one, changes nothing', async () => {
    const { svc, changed, db } = setup({ id: 'u1', email: 'old@x.com' });
    await svc.savePreferences('u1', { email: 'OLD@x.com' } as any);
    await svc.savePreferences('u1', { goal: 'work' } as any);
    expect(changed).toEqual([]);
    expect(db.ops).toEqual(['list', 'select', 'update', 'update']);
  });

  it('an admin changing the address also starts confirmation again', async () => {
    const { svc, changed } = setup({ id: 'u1', email: null });
    await svc.adminUpdateUser('u1', { email: 'a@x.com' } as any);
    expect(changed).toEqual([['u1', 'a@x.com']]);
  });
});
