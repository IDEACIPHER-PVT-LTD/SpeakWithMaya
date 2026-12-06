import { describe, it, expect } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { SessionsService, INTRO_SESSION_TOPIC } from './sessions.service.js';

const SID = '11111111-1111-4111-8111-111111111111';

/** Fake profile row + consume_hint RPC that behaves like the SQL function. */
function fakeDb(profile: { plan_tier: string; plan_status: string; hints_balance?: number; addon_hints_balance?: number }) {
  const row = { hints_balance: 0, addon_hints_balance: 0, ...profile };
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { ...row }, error: null }),
  };
  return {
    row,
    rpcCalls: 0,
    from: () => chain,
    async rpc(name: string) {
      this.rpcCalls++;
      expect(name).toBe('consume_hint');
      if (row.hints_balance > 0) {
        row.hints_balance--;
        return { data: { ok: true, source: 'monthly', hints_balance: row.hints_balance, addon_hints_balance: row.addon_hints_balance }, error: null };
      }
      if (row.addon_hints_balance > 0) {
        row.addon_hints_balance--;
        return { data: { ok: true, source: 'addon', hints_balance: 0, addon_hints_balance: row.addon_hints_balance }, error: null };
      }
      return { data: { ok: false, hints_balance: 0, addon_hints_balance: 0 }, error: null };
    },
  };
}

function service(db: any, topic = 'Casual Chat', owner = 'u1') {
  const svc: any = new SessionsService();
  svc.supabase = db;
  svc.activeSessions.set(SID, { userId: owner, topic });
  return svc as SessionsService;
}

describe('SessionsService.useHint', () => {
  it('Starter: 2 free hints per call, then blocked', async () => {
    const db = fakeDb({ plan_tier: 'starter', plan_status: 'active' });
    const svc = service(db);
    const a = await svc.useHint('u1', SID, 'q1');
    expect(a).toMatchObject({ allowed: true, source: 'starter_free', starterFreeLeft: 1 });
    expect(await svc.useHint('u1', SID, 'q2')).toMatchObject({ allowed: true, starterFreeLeft: 0 });
    expect(await svc.useHint('u1', SID, 'q3')).toMatchObject({ allowed: false, reason: 'starter_limit' });
  });

  it('Starter with bought hints keeps going after the free ones', async () => {
    const db = fakeDb({ plan_tier: 'starter', plan_status: 'active', addon_hints_balance: 1 });
    const svc = service(db);
    await svc.useHint('u1', SID, 'q1');
    await svc.useHint('u1', SID, 'q2');
    expect(await svc.useHint('u1', SID, 'q3')).toMatchObject({ allowed: true, source: 'addon', addonHintsBalance: 0 });
    expect(await svc.useHint('u1', SID, 'q4')).toMatchObject({ allowed: false });
  });

  it('Premium spends monthly hints, then bought hints, then stops', async () => {
    const db = fakeDb({ plan_tier: 'premium', plan_status: 'active', hints_balance: 1, addon_hints_balance: 1 });
    const svc = service(db);
    expect(await svc.useHint('u1', SID, 'q1')).toMatchObject({ allowed: true, source: 'monthly', hintsBalance: 0 });
    expect(await svc.useHint('u1', SID, 'q2')).toMatchObject({ allowed: true, source: 'addon' });
    expect(await svc.useHint('u1', SID, 'q3')).toMatchObject({ allowed: false, reason: 'no_hints' });
  });

  it('opening the same hint again is free', async () => {
    const db = fakeDb({ plan_tier: 'premium', plan_status: 'active', hints_balance: 5 });
    const svc = service(db);
    await svc.useHint('u1', SID, 'q1');
    expect(await svc.useHint('u1', SID, 'q1')).toMatchObject({ allowed: true, source: 'already_open' });
    expect(db.rpcCalls).toBe(1);
  });

  it('free intro call and Pro Pass trials do not spend hints', async () => {
    const intro = fakeDb({ plan_tier: 'starter', plan_status: 'active' });
    const svc = service(intro, INTRO_SESSION_TOPIC);
    for (const q of ['a', 'b', 'c', 'd']) {
      expect((await svc.useHint('u1', SID, q)).allowed).toBe(true);
    }
    expect(intro.rpcCalls).toBe(0);

    const trial = fakeDb({ plan_tier: 'pro', plan_status: 'trialing' });
    const svc2 = service(trial);
    expect(await svc2.useHint('u1', SID, 'x')).toMatchObject({ allowed: true, source: 'free' });
    expect(trial.rpcCalls).toBe(0);
  });

  it("refuses another learner's call", async () => {
    const svc = service(fakeDb({ plan_tier: 'premium', plan_status: 'active' }), 'Casual Chat', 'someone-else');
    await expect(svc.useHint('u1', SID, 'q1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows the hint when the balance cannot be read (fail open)', async () => {
    const svc: any = new SessionsService();
    const chain: any = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: { message: 'column missing' } }) };
    svc.supabase = { from: () => chain };
    expect(await svc.useHint('u1', SID, 'q1')).toMatchObject({ allowed: true });
  });
});
