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
