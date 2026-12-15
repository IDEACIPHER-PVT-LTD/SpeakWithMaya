import { describe, it, expect, vi } from 'vitest';
import { SessionsService } from './sessions.service.js';

const NOW = new Date('2026-12-15T12:00:00.000Z').getTime();
const DAY_MS = 24 * 60 * 60 * 1000;

const OLD_SID = '11111111-1111-4111-8111-111111111111';
const FRESH_SID = '22222222-2222-4222-8222-222222222222';
const ORPHAN_SID = '33333333-3333-4333-8333-333333333333';

function makeFakeSupabase() {
  const removed: string[][] = [];
  const folders: Record<string, Array<{ name: string }>> = {
    '': [{ name: OLD_SID }, { name: FRESH_SID }, { name: ORPHAN_SID }],
    [OLD_SID]: [{ name: 'full_conversation.webm' }, { name: 'turns' }],
    [`${OLD_SID}/turns`]: [{ name: 'user_turn_1.webm' }, { name: 'model_turn_1.webm' }],
    [FRESH_SID]: [{ name: 'full_conversation.webm' }, { name: 'turns' }],
    [`${FRESH_SID}/turns`]: [{ name: 'user_turn_1.webm' }],
    [ORPHAN_SID]: [{ name: 'full_conversation.webm' }],
    [`${ORPHAN_SID}/turns`]: [],
  };

  const sessionsRows = [
    { id: OLD_SID, start_time: new Date(NOW - 8 * DAY_MS).toISOString(), created_at: new Date(NOW - 8 * DAY_MS).toISOString() },
    { id: FRESH_SID, start_time: new Date(NOW - 2 * DAY_MS).toISOString(), created_at: new Date(NOW - 2 * DAY_MS).toISOString() },
  ];

  const supabase = {
    storage: {
      from: () => ({
        list: vi.fn(async (prefix: string = '') => ({ data: folders[prefix] ?? [], error: null })),
        remove: vi.fn(async (paths: string[]) => {
          removed.push(paths);
          return { data: paths.map((name) => ({ name })), error: null };
        }),
      }),
    },
    from: () => ({
      select: () => ({
        in: async (_col: string, ids: string[]) => ({
          data: sessionsRows.filter((r) => ids.includes(r.id)),
          error: null,
        }),
      }),
    }),
  };

  return { supabase, removed };
}

describe('7-day recording retention (purgeExpiredRecordings)', () => {
  it('deletes recordings older than 7 days and orphaned folders, while keeping recent ones', async () => {
    const { supabase, removed } = makeFakeSupabase();
    const svc = Object.create(SessionsService.prototype) as any;
    svc.supabase = supabase;
    svc.logger = { log: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
    svc.recordingFolderCache = new Map();
    svc.completedSessionFilesCache = new Map();

    const res = await svc.purgeExpiredRecordings(NOW);

    expect(res).toEqual({
      retentionDays: 7,
      sessionsProcessed: 2,
      filesDeleted: 4,
    });
    expect(removed).toEqual([
      [
        `${OLD_SID}/full_conversation.webm`,
        `${OLD_SID}/turns/user_turn_1.webm`,
        `${OLD_SID}/turns/model_turn_1.webm`,
      ],
      [`${ORPHAN_SID}/full_conversation.webm`],
    ]);
    // Fresh session (< 7 days) must never be deleted
    expect(removed.flat().some((p) => p.startsWith(FRESH_SID))).toBe(false);
  });
});
