import { describe, expect, it } from 'vitest';
import { SupabaseNotificationStore } from './notification-store.supabase.js';

/** Records every query-builder call; resolves with `result` when awaited. */
function fakeDb(result: { data: unknown; error: { code?: string; message: string } | null }) {
  const calls: [string, unknown[]][] = [];
  const builder: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(result);
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return builder;
        };
      },
    },
  );
  return { db: { from: (table: string) => (calls.push(['from', [table]]), builder) } as any, calls };
}

describe('SupabaseNotificationStore.recentLog', () => {
  it('leaves out skipped rows, so the row limit never pushes real sends out of the cap window', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    await new SupabaseNotificationStore(db).recentLog('u1', new Date('2026-12-01T00:00:00Z'));
    expect(calls).toContainEqual(['not', ['status', 'like', 'skipped:%']]);
  });
});

describe('SupabaseNotificationStore.insertLog', () => {
  const row = {
    userId: 'u1',
    type: 'daily_reminder',
    category: 'reminders' as const,
    status: 'sending',
    deviceCount: 0,
    holdout: false,
    sentAt: new Date('2026-12-12T12:30:00Z'),
    dedupeKey: 'daily_reminder:2026-12-12',
  };

  it('sends the dedupe key', async () => {
    const { db, calls } = fakeDb({ data: { id: 'log-1' }, error: null });
    expect(await new SupabaseNotificationStore(db).insertLog(row)).toBe('log-1');
    const insert = calls.find(([op]) => op === 'insert');
    expect(insert?.[1][0]).toMatchObject({ dedupe_key: 'daily_reminder:2026-12-12' });
  });

  it('returns null on a unique-key conflict', async () => {
    const { db } = fakeDb({ data: null, error: { code: '23505', message: 'dup' } });
    expect(await new SupabaseNotificationStore(db).insertLog(row)).toBeNull();
  });

  it('throws on other errors', async () => {
    const { db } = fakeDb({ data: null, error: { code: '42P01', message: 'no table' } });
    await expect(new SupabaseNotificationStore(db).insertLog(row)).rejects.toThrow('no table');
  });
});

describe('SupabaseNotificationStore scheduler reads', () => {
  it('practiceSessions filters by user ids, since and at least 60 s', async () => {
    const { db, calls } = fakeDb({
      data: [{ user_id: 'u1', start_time: '2026-12-11T04:30:00Z', duration_seconds: 300 }],
      error: null,
    });
    const since = new Date('2026-11-28T00:00:00Z');
    const out = await new SupabaseNotificationStore(db).practiceSessions(['u1', 'u2'], since);
    expect(calls).toContainEqual(['from', ['sessions']]);
    expect(calls).toContainEqual(['in', ['user_id', ['u1', 'u2']]]);
    expect(calls).toContainEqual(['gte', ['start_time', since.toISOString()]]);
    expect(calls).toContainEqual(['gte', ['duration_seconds', 60]]);
    expect(out.get('u1')).toEqual([{ startTime: new Date('2026-12-11T04:30:00Z'), durationSeconds: 300 }]);
    expect(out.has('u2')).toBe(false);
  });

  it('listPushUserIds returns each user once', async () => {
    const { db } = fakeDb({ data: [{ user_id: 'a' }, { user_id: 'a' }, { user_id: 'b' }], error: null });
    expect((await new SupabaseNotificationStore(db).listPushUserIds()).sort()).toEqual(['a', 'b']);
  });

  it('splits long id lists into chunks of 200', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    const ids = Array.from({ length: 450 }, (_, i) => `u${i}`);
    await new SupabaseNotificationStore(db).dailyGoals(ids);
    const ins = calls.filter(([op]) => op === 'in').map(([, args]) => (args[1] as string[]).length);
    expect(ins).toEqual([200, 200, 50]);
  });

  it('getPrefsMany and dailyGoals map rows by user', async () => {
    const prefs = fakeDb({
      data: [{ user_id: 'u1', reminders: true, progress: false, offers: false, reminder_hour: 7, offers_consent_at: null, offers_consent_source: null }],
      error: null,
    });
    const p = await new SupabaseNotificationStore(prefs.db).getPrefsMany(['u1']);
    expect(p.get('u1')).toMatchObject({ reminders: true, progress: false, reminderHour: 7 });
    const goals = fakeDb({ data: [{ id: 'u1', daily_goal_minutes: 15 }, { id: 'u2', daily_goal_minutes: null }], error: null });
    const g = await new SupabaseNotificationStore(goals.db).dailyGoals(['u1', 'u2']);
    expect(g.get('u1')).toBe(15);
    expect(g.has('u2')).toBe(false);
  });
});

describe('SupabaseNotificationStore review fixes', () => {
  const base = {
    userId: 'u1',
    type: 'admin_test',
    category: 'transactional' as const,
    status: 'sending',
    deviceCount: 0,
    holdout: false,
    sentAt: new Date('2026-12-12T12:30:00Z'),
  };

  it('insertLog without a key does not send the dedupe_key column (works before migration 036)', async () => {
    const { db, calls } = fakeDb({ data: { id: 'log-1' }, error: null });
    await new SupabaseNotificationStore(db).insertLog(base);
    const insert = calls.find(([op]) => op === 'insert');
    expect(insert?.[1][0]).not.toHaveProperty('dedupe_key');
  });

  it('finishLog with releaseKey clears dedupe_key', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseNotificationStore(db).finishLog('log-1', 'failed', 0, true);
    expect(calls).toContainEqual(['update', [{ status: 'failed', device_count: 0, dedupe_key: null }]]);
  });

  it('practiceSessions pages in a stable order (start_time, then id)', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    await new SupabaseNotificationStore(db).practiceSessions(['u1'], new Date('2026-12-01T00:00:00Z'));
    expect(calls).toContainEqual(['order', ['id']]);
  });
});

describe('SupabaseNotificationStore.releaseStaleSending', () => {
  it('marks old sending rows failed and frees their key', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 'a' }, { id: 'b' }], error: null });
    const before = new Date('2026-12-12T12:35:00Z');
    expect(await new SupabaseNotificationStore(db).releaseStaleSending(before)).toBe(2);
    expect(calls).toContainEqual(['update', [{ status: 'failed', dedupe_key: null }]]);
    expect(calls).toContainEqual(['eq', ['status', 'sending']]);
    expect(calls).toContainEqual(['lt', ['sent_at', before.toISOString()]]);
  });
});

describe('SupabaseNotificationStore.upsertDevice', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  it('saves the app version when given', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseNotificationStore(db).upsertDevice('u1', 'android', 'tok', now, '1.0.3');
    expect(calls.find(([op]) => op === 'upsert')?.[1][0]).toMatchObject({ app_version: '1.0.3', platform: 'android' });
  });
  it('leaves app_version out when the app sent none (older apps keep their last value)', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseNotificationStore(db).upsertDevice('u1', 'web', 'tok', now);
    expect(calls.find(([op]) => op === 'upsert')?.[1][0]).not.toHaveProperty('app_version');
  });
});

describe('SupabaseNotificationStore Phase 2 alignment', () => {
  const now = new Date('2026-12-14T02:35:00Z');

  it('recentLog counts push rows only (in-app offers never count toward push caps)', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    await new SupabaseNotificationStore(db).recentLog('u1', new Date('2026-12-01T00:00:00Z'));
    expect(calls).toContainEqual(['eq', ['channel', 'push']]);
  });

  it('insertLog writes channel, send_after, expires_at and payload when given', async () => {
    const { db, calls } = fakeDb({ data: { id: 'log-1' }, error: null });
    const payload = { cooldownHours: 20, message: { title: 't', body: 'b', link: '/dashboard' } };
    await new SupabaseNotificationStore(db).insertLog({
      userId: 'u1',
      type: 'weekly_summary',
      category: 'progress',
      status: 'deferred',
      deviceCount: 0,
      holdout: false,
      sentAt: now,
      sendAfter: new Date('2026-12-14T02:30:00Z'),
      expiresAt: new Date('2026-12-21T02:30:00Z'),
      payload,
    });
    expect(calls.find(([op]) => op === 'insert')?.[1][0]).toMatchObject({
      channel: 'push',
      status: 'deferred',
      send_after: '2026-12-14T02:30:00.000Z',
      expires_at: '2026-12-21T02:30:00.000Z',
      payload,
    });
  });

  it('insertLog leaves the new columns out when not given (works before migration 038)', async () => {
    const { db, calls } = fakeDb({ data: { id: 'log-1' }, error: null });
    await new SupabaseNotificationStore(db).insertLog({
      userId: 'u1', type: 'admin_test', category: 'transactional', status: 'sending', deviceCount: 0, holdout: false, sentAt: now,
    });
    const row = calls.find(([op]) => op === 'insert')?.[1][0];
    expect(row).not.toHaveProperty('send_after');
    expect(row).not.toHaveProperty('expires_at');
    expect(row).not.toHaveProperty('payload');
  });

  it('insertLog writes the in_app channel', async () => {
    const { db, calls } = fakeDb({ data: { id: 'log-1' }, error: null });
    await new SupabaseNotificationStore(db).insertLog({
      userId: 'u1', type: 'premium_offer', category: 'offers', channel: 'in_app', status: 'shown', deviceCount: 0, holdout: false, sentAt: now,
    });
    expect(calls.find(([op]) => op === 'insert')?.[1][0]).toMatchObject({ channel: 'in_app' });
  });

  it('claimDeferred only claims a row that is still deferred and stamps the send time', async () => {
    const won = fakeDb({ data: [{ id: 'd1' }], error: null });
    expect(await new SupabaseNotificationStore(won.db).claimDeferred('d1', now)).toBe(true);
    expect(won.calls).toContainEqual(['update', [{ status: 'sending', sent_at: now.toISOString() }]]);
    expect(won.calls).toContainEqual(['eq', ['status', 'deferred']]);
    const lost = fakeDb({ data: [], error: null });
    expect(await new SupabaseNotificationStore(lost.db).claimDeferred('d1', now)).toBe(false); // Review Focus 3
  });

  it('dueDeferred reads deferred rows due now, oldest first', async () => {
    const { db, calls } = fakeDb({
      data: [
        {
          id: 'd1', user_id: 'u1', type: 'weekly_summary', category: 'progress', dedupe_key: 'weekly_summary:2026-12-13',
          expires_at: '2026-12-20T12:30:00Z', payload: { cooldownHours: 144, message: { title: 't', body: 'b', link: '/history' } },
        },
      ],
      error: null,
    });
    const rows = await new SupabaseNotificationStore(db).dueDeferred(now, 200);
    expect(calls).toContainEqual(['eq', ['status', 'deferred']]);
    expect(calls).toContainEqual(['lte', ['send_after', now.toISOString()]]);
    expect(calls).toContainEqual(['order', ['send_after', { ascending: true }]]);
    expect(calls).toContainEqual(['limit', [200]]);
    expect(rows[0]).toEqual({
      id: 'd1', userId: 'u1', type: 'weekly_summary', category: 'progress', dedupeKey: 'weekly_summary:2026-12-13',
      expiresAt: new Date('2026-12-20T12:30:00Z'), payload: { cooldownHours: 144, message: { title: 't', body: 'b', link: '/history' } },
    });
  });

  it('markLog dismissed sets dismissed_at once', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseNotificationStore(db).markLog('u1', 'log-1', 'dismissed', now);
    expect(calls).toContainEqual(['update', [{ dismissed_at: now.toISOString() }]]);
    expect(calls).toContainEqual(['is', ['dismissed_at', null]]);
  });

  it('recentOffers reads in-app rows of the type, newest first', async () => {
    const { db, calls } = fakeDb({
      data: [{ sent_at: '2026-12-13T10:00:00Z', clicked_at: null, dismissed_at: '2026-12-13T10:01:00Z' }],
      error: null,
    });
    const rows = await new SupabaseNotificationStore(db).recentOffers('u1', 'premium_offer', 3);
    expect(calls).toContainEqual(['eq', ['channel', 'in_app']]);
    expect(calls).toContainEqual(['eq', ['type', 'premium_offer']]);
    expect(calls).toContainEqual(['limit', [3]]);
    expect(rows).toEqual([{ sentAt: new Date('2026-12-13T10:00:00Z'), clickedAt: null, dismissedAt: new Date('2026-12-13T10:01:00Z') }]);
  });

  it('phoneNumbers and planTier read profiles', async () => {
    const phones = fakeDb({ data: [{ id: 'u1', phone_number: '+94771234567' }, { id: 'u2', phone_number: null }], error: null });
    const m = await new SupabaseNotificationStore(phones.db).phoneNumbers(['u1', 'u2']);
    expect(m.get('u1')).toBe('+94771234567');
    expect(m.has('u2')).toBe(false);
    const tier = fakeDb({ data: { plan_tier: 'premium' }, error: null });
    expect(await new SupabaseNotificationStore(tier.db).planTier('u1')).toBe('premium');
    const none = fakeDb({ data: null, error: null });
    expect(await new SupabaseNotificationStore(none.db).planTier('u1')).toBeNull();
  });
});

describe('SupabaseNotificationStore language setting', () => {
  it('reads the saved mode', async () => {
    const { db } = fakeDb({ data: { language_mode: 'country' }, error: null });
    expect(await new SupabaseNotificationStore(db).getLanguageMode()).toBe('country');
  });

  it('uses Sinhala when unset, unknown or unreadable (before migration 043)', async () => {
    expect(await new SupabaseNotificationStore(fakeDb({ data: null, error: null }).db).getLanguageMode()).toBe('si');
    expect(await new SupabaseNotificationStore(fakeDb({ data: { language_mode: 'fr' }, error: null }).db).getLanguageMode()).toBe('si');
    expect(await new SupabaseNotificationStore(fakeDb({ data: null, error: { message: 'column does not exist' } }).db).getLanguageMode()).toBe('si');
  });

  it('saves the mode on the global row', async () => {
    const { db, calls } = fakeDb({ data: null, error: null });
    await new SupabaseNotificationStore(db).setLanguageMode('en', 'admin', new Date('2026-12-13T10:00:00Z'));
    expect(calls).toContainEqual(['upsert', [{ id: 'global', language_mode: 'en', updated_by: 'admin', updated_at: '2026-12-13T10:00:00.000Z' }, { onConflict: 'id' }]]);
  });
});

describe('SupabaseNotificationStore Phase 3 reads', () => {
  const since = new Date('2026-12-07T00:00:00+05:30');

  it('activeUserIds reads learners with a 60 s session since the start, once each', async () => {
    const { db, calls } = fakeDb({ data: [{ user_id: 'a' }, { user_id: 'a' }, { user_id: 'b' }], error: null });
    expect(await new SupabaseNotificationStore(db).activeUserIds(since)).toEqual(['a', 'b']);
    expect(calls).toContainEqual(['gte', ['start_time', since.toISOString()]]);
    expect(calls).toContainEqual(['gte', ['duration_seconds', 60]]);
  });

  it('xpRows reads the leaderboard columns, sessions and events only since the start', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    await new SupabaseNotificationStore(db).xpRows(['a'], since);
    expect(calls).toContainEqual(['from', ['user_roadmap_progress']]);
    expect(calls).toContainEqual(['select', ['user_id, duration_seconds, created_at, roadmap_level_id']]);
    expect(calls).toContainEqual(['select', ['user_id, amount, created_at']]);
    expect(calls.filter(([op, a]) => op === 'gte' && a[0] === 'created_at')).toHaveLength(2);
    expect(calls).toContainEqual(['in', ['user_id', ['a']]]);
  });
});

describe('SupabaseNotificationStore Part B facts', () => {
  it('learnerFacts maps profiles', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 'u1', created_at: '2026-12-01T00:00:00Z', plan_tier: 'premium', plan_status: 'canceled', minutes_reset_at: '2026-12-15T00:00:00Z' }], error: null });
    const m = await new SupabaseNotificationStore(db).learnerFacts(['u1']);
    // Only columns that exist: one unknown name fails the whole scheduler run
    expect(calls).toContainEqual(['select', ['id, created_at, plan_tier, plan_status, minutes_reset_at, monthly_minutes_allowance']]);
    expect(m.get('u1')).toEqual({ signupAt: new Date('2026-12-01T00:00:00Z'), tier: 'premium', planStatus: 'canceled', periodEnd: new Date('2026-12-15T00:00:00Z'), allowanceMinutes: null });
  });

  it('subscriptionFacts keeps the newest subscription per learner', async () => {
    const { db } = fakeDb({
      data: [
        { user_id: 'u1', status: 'ACTIVE', intro_cycles_remaining: 0, installments_paid: 1, next_billing_date: '2026-12-18', created_at: '2026-11-18T00:00:00Z' },
        { user_id: 'u1', status: 'CANCELLED', intro_cycles_remaining: 1, installments_paid: 0, next_billing_date: null, created_at: '2026-10-01T00:00:00Z' },
      ],
      error: null,
    });
    const m = await new SupabaseNotificationStore(db).subscriptionFacts(['u1']);
    expect(m.get('u1')).toEqual({ status: 'ACTIVE', introCyclesRemaining: 0, installmentsPaid: 1, nextBillingDate: '2026-12-18' });
  });

  it('offerViews keeps the newest view per learner', async () => {
    const { db } = fakeDb({ data: [{ user_id: 'u1', sent_at: '2026-12-10T10:00:00Z' }, { user_id: 'u1', sent_at: '2026-12-08T10:00:00Z' }], error: null });
    const m = await new SupabaseNotificationStore(db).offerViews(['u1'], new Date('2026-12-01T00:00:00Z'));
    expect(m.get('u1')).toEqual(new Date('2026-12-10T10:00:00Z'));
  });
});
