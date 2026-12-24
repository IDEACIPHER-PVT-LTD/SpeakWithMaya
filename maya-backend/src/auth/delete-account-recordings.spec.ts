import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';

const USER = 'user-1';
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

/** Chainable fake: profiles select → the profile, sessions select → the user's sessions, every delete → ok. */
function setup(removeError: Error | null = null) {
  const removed: string[][] = [];
  const deletedTables: string[] = [];
  const updates: Array<{ table: string; values: any; filters: Array<[string, any]> }> = [];
  const folders: Record<string, Array<{ name: string }>> = {
    [S1]: [{ name: 'full_conversation.webm' }, { name: 'turns' }],
    [`${S1}/turns`]: [{ name: 'user_turn_1.webm' }],
    [S2]: [{ name: 'full_conversation.webm' }],
    [OTHER]: [{ name: 'full_conversation.webm' }],
  };
  const profile = { id: USER, phone_number: '+94770000000', plan_tier: 'free', plan_status: 'active' };

  const db = {
    from(table: string) {
      let op = 'select';
      let current: { table: string; values: any; filters: Array<[string, any]> } | null = null;
      const answer = () => {
        if (op === 'delete' || op === 'update') return Promise.resolve({ data: null, error: null });
        if (table === 'profiles') return Promise.resolve({ data: { ...profile }, error: null });
        if (table === 'sessions') return Promise.resolve({ data: [{ id: S1 }, { id: S2 }], error: null });
        return Promise.resolve({ data: null, error: null });
      };
      const q: any = {
        select: () => q,
        delete: () => ((op = 'delete'), deletedTables.push(table), q),
        update: (values: any) => {
          op = 'update';
          current = { table, values, filters: [] };
          updates.push(current);
          return q;
        },
        eq: (col: string, val: any) => (current?.filters.push([col, val]), q),
        in: () => q,
        maybeSingle: () => answer(),
        single: () => answer(),
        then: (res: any, rej: any) => answer().then(res, rej),
      };
      return q;
    },
    storage: {
      from: () => ({
        list: vi.fn(async (prefix: string = '') => ({ data: folders[prefix] ?? [], error: null })),
        remove: vi.fn(async (paths: string[]) => {
          removed.push(paths);
          return { data: null, error: removeError };
        }),
      }),
    },
    auth: { admin: { deleteUser: vi.fn(async () => ({ error: null })) } },
  };

  const config = { get: (k: string) => (k === 'SUPABASE_URL' ? 'https://placeholder.supabase.co' : 'placeholder-key') };
  const svc = new AuthService(config as any, {} as any, {} as any, {} as any);
  (svc as any).supabase = db;
  // Test account → billing cancellation is skipped; this spec is about data removal only.
  vi.spyOn(svc as any, 'getAppConfig').mockResolvedValue({ testAccounts: [{ id: USER, phoneNumber: '' }] });
  vi.spyOn(svc as any, 'updateAppConfig').mockResolvedValue(undefined);
  return { svc, removed, deletedTables, updates };
}

describe('deleteUser removes call recordings', () => {
  it("deletes every recording of the user's sessions and no one else's", async () => {
    const { svc, removed, deletedTables } = setup();
    const res = await svc.deleteUser(USER);
    expect(res.success).toBe(true);
    expect(removed.flat().sort()).toEqual(
      [`${S1}/full_conversation.webm`, `${S1}/turns/user_turn_1.webm`, `${S2}/full_conversation.webm`].sort(),
    );
    expect(removed.flat().some((p) => p.startsWith(OTHER))).toBe(false);
    expect(deletedTables).toEqual(expect.arrayContaining(['sessions', 'session_transcripts', 'profiles']));
  });

  it('keeps money records (orders, invoices) and call costs (usage_ledger): the database anonymises them', async () => {
    const { svc, deletedTables } = setup();
    const res = await svc.deleteUser(USER, 'learner');
    expect(res.success).toBe(true);
    expect(deletedTables).toContain('profiles');
    expect(deletedTables).not.toContain('orders');
    expect(deletedTables).not.toContain('invoices');
    expect(deletedTables).not.toContain('usage_ledger');
  });

  it('records who asked for the deletion on the account_deletions row', async () => {
    const { svc, updates } = setup();
    await svc.deleteUser(USER, 'learner');
    const rec = updates.find((u) => u.table === 'account_deletions');
    expect(rec).toBeDefined();
    expect(rec!.values).toMatchObject({ requested_by: 'learner' });
    expect(rec!.filters).toEqual(expect.arrayContaining([['user_id', USER]]));
  });

  it('marks an admin deletion as admin', async () => {
    const { svc, updates } = setup();
    await svc.deleteUser(USER, 'admin');
    expect(updates.find((u) => u.table === 'account_deletions')!.values).toMatchObject({ requested_by: 'admin' });
  });

  it('still deletes the account when storage fails (the retention purge removes the files later)', async () => {
    const { svc, deletedTables } = setup(new Error('R2 down'));
    const res = await svc.deleteUser(USER);
    expect(res.success).toBe(true);
    expect(deletedTables).toContain('profiles');
  });
});
