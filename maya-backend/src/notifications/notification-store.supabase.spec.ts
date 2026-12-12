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
