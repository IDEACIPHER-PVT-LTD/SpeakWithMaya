import { describe, expect, it } from 'vitest';
import { SupabaseInboxStore } from './inbox-store.supabase.js';

type Result = { data: unknown; error: { code?: string; message: string } | null; count?: number | null };

/** Records every query-builder call; each awaited query resolves with the next result in `results`. */
function fakeDb(...results: Result[]) {
  const calls: [string, unknown[]][] = [];
  let next = 0;
  const builder: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(results[Math.min(next++, results.length - 1)]);
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return builder;
        };
      },
    },
  );
  return { db: { from: (table: string) => (calls.push(['from', [table]]), builder) } as any, calls };
}

const now = new Date('2026-12-13T10:00:00Z');

describe('SupabaseInboxStore', () => {
  it('list filters in SQL', async () => {
    const { db, calls } = fakeDb({ data: [], error: null });
    await new SupabaseInboxStore(db).list('u1', now);
    const since = new Date(now.getTime() - 30 * 24 * 3_600_000).toISOString();
    expect(calls).toContainEqual(['from', ['notification_inbox']]);
    expect(calls).toContainEqual(['eq', ['user_id', 'u1']]);
    expect(calls).toContainEqual(['is', ['resolved_at', null]]);
    expect(calls).toContainEqual(['gte', ['created_at', since]]);
    expect(calls).toContainEqual(['or', [`expires_at.is.null,expires_at.gt.${now.toISOString()}`]]);
    expect(calls).toContainEqual(['order', ['created_at', { ascending: false }]]);
  });

  it('list maps rows to camelCase items', async () => {
    const row = {
      id: 'i1', type: 'weekly_report', category: 'progress', surface: 'foryou', priority: 30,
      title: 'T', body: 'B', cta: 'View', action: { kind: 'week' }, group_key: 'maya-weekly_report',
      log_id: 'l1', payload: { days: 1 }, created_at: '2026-12-13T09:00:00Z', expires_at: null,
      read_at: null, dismissed_at: null, resolved_at: null,
    };
    const { db } = fakeDb({ data: [row], error: null });
    const [item] = await new SupabaseInboxStore(db).list('u1', now);
    expect(item).toMatchObject({ id: 'i1', groupKey: 'maya-weekly_report', logId: 'l1', action: { kind: 'week' }, readAt: null });
    expect(item.createdAt).toEqual(new Date('2026-12-13T09:00:00Z'));
  });

  it('dismiss sends a filter on surface', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 'i1' }], error: null });
    expect(await new SupabaseInboxStore(db).dismiss('u1', 'i1', now)).toBe('ok');
    expect(calls).toContainEqual(['neq', ['surface', 'urgent']]);
    expect(calls).toContainEqual(['eq', ['user_id', 'u1']]);
  });

  it('dismiss reads the row when nothing changed, to tell urgent from not found', async () => {
    const urgent = fakeDb({ data: [], error: null }, { data: { surface: 'urgent', dismissed_at: null }, error: null });
    expect(await new SupabaseInboxStore(urgent.db).dismiss('u1', 'i1', now)).toBe('urgent');
    const missing = fakeDb({ data: [], error: null }, { data: null, error: null });
    expect(await new SupabaseInboxStore(missing.db).dismiss('u1', 'i1', now)).toBe('not_found');
    const already = fakeDb({ data: [], error: null }, { data: { surface: 'foryou', dismissed_at: 'x' }, error: null });
    expect(await new SupabaseInboxStore(already.db).dismiss('u1', 'i1', now)).toBe('ok');
  });

  it('markReadByLog only touches unread rows of the learner', async () => {
    const { db, calls } = fakeDb({ data: [{ id: 'i9' }], error: null });
    expect(await new SupabaseInboxStore(db).markReadByLog('u1', 'log-1', now)).toBe('i9');
    expect(calls).toContainEqual(['eq', ['log_id', 'log-1']]);
    expect(calls).toContainEqual(['is', ['read_at', null]]);
  });

  it('throws on errors', async () => {
    const { db } = fakeDb({ data: null, error: { message: 'no table' } });
    await expect(new SupabaseInboxStore(db).list('u1', now)).rejects.toThrow('no table');
  });
});

describe('SupabaseInboxStore dedupe', () => {
  const base = {
    userId: 'u1', type: 't', category: 'reminders' as const, surface: 'bell' as const, priority: 0, title: 'T', body: 'B',
    cta: null, action: null, groupKey: 'g', logId: null, payload: null, createdAt: now, expiresAt: null, dedupeKey: 'k',
  };
  it('sends the dedupe key and returns null on a unique-key conflict', async () => {
    const { db, calls } = fakeDb({ data: null, error: { code: '23505', message: 'dup' } });
    expect(await new SupabaseInboxStore(db).insert(base)).toBeNull();
    expect(calls.find(([op]) => op === 'insert')?.[1][0]).toMatchObject({ dedupe_key: 'k' });
  });
});
