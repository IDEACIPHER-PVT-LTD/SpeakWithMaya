import { describe, expect, it } from 'vitest';
import { SupabaseNotificationStore } from './notification-store.supabase.js';

/** Records every query-builder call; resolves with `result` when awaited. */
function fakeDb(result: { data: unknown; error: null }) {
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
