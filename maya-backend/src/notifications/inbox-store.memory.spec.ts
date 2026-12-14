import { describe, expect, it } from 'vitest';
import { MemoryInboxStore } from './inbox-store.memory.js';
import type { NewInboxItem } from './inbox-store.js';

const now = new Date('2026-12-13T10:00:00Z');
const DAY = 24 * 3_600_000;

function item(over: Partial<NewInboxItem> = {}): NewInboxItem {
  return {
    userId: 'u1',
    type: 'daily_reminder',
    category: 'reminders',
    surface: 'bell',
    priority: 0,
    title: 't',
    body: 'b',
    cta: null,
    action: null,
    groupKey: 'maya-daily_reminder',
    logId: null,
    payload: null,
    createdAt: new Date(now.getTime() - 3_600_000),
    expiresAt: null,
    ...over,
  };
}

describe('MemoryInboxStore', () => {
  it('list leaves out expired, resolved and 30-day-old items, newest first', async () => {
    const s = new MemoryInboxStore();
    await s.insert(item({ expiresAt: new Date(now.getTime() - DAY) }));
    const resolved = (await s.insert(item({ groupKey: 'g-resolved' })))!;
    await s.resolve('u1', 'g-resolved', now);
    await s.insert(item({ createdAt: new Date(now.getTime() - 31 * DAY) }));
    const fresh = (await s.insert(item({ title: 'fresh' })))!;
    const older = (await s.insert(item({ title: 'older', createdAt: new Date(now.getTime() - 2 * DAY) })))!;
    const list = await s.list('u1', now);
    expect(list.map((i) => i.id)).toEqual([fresh.id, older.id]);
    expect(list.some((i) => i.id === resolved.id)).toBe(false);
  });

  it('dismiss refuses urgent items', async () => {
    const s = new MemoryInboxStore();
    const urgent = (await s.insert(item({ surface: 'urgent' })))!;
    const foryou = (await s.insert(item({ surface: 'foryou' })))!;
    expect(await s.dismiss('u1', urgent.id, now)).toBe('urgent');
    expect((await s.list('u1', now)).find((i) => i.id === urgent.id)?.dismissedAt).toBeNull();
    expect(await s.dismiss('u1', foryou.id, now)).toBe('ok');
    expect(await s.dismiss('u1', 'missing', now)).toBe('not_found');
  });

  it('markReadByLog marks the item with that log id', async () => {
    const s = new MemoryInboxStore();
    const a = (await s.insert(item({ logId: 'log-1' })))!;
    expect(await s.markReadByLog('u1', 'log-1', now)).toBe(a.id);
    expect(await s.markReadByLog('u1', 'log-1', now)).toBeNull();
  });

  it('markAllRead returns only the ids it changed', async () => {
    const s = new MemoryInboxStore();
    const a = (await s.insert(item()))!;
    const b = (await s.insert(item()))!;
    await s.markRead('u1', a.id, now);
    expect(await s.markAllRead('u1', now)).toEqual([b.id]);
  });

  it('resolve sets resolvedAt on every unresolved item with the group key', async () => {
    const s = new MemoryInboxStore();
    const a = (await s.insert(item({ groupKey: 'g' })))!;
    const b = (await s.insert(item({ groupKey: 'g' })))!;
    await s.insert(item({ groupKey: 'other' }));
    expect((await s.resolve('u1', 'g', now)).sort()).toEqual([a.id, b.id].sort());
    expect(await s.resolve('u1', 'g', now)).toEqual([]);
    expect((await s.list('u1', now)).length).toBe(1);
  });

  it("a learner cannot touch another learner's item", async () => {
    const s = new MemoryInboxStore();
    const a = (await s.insert(item()))!;
    expect(await s.markRead('u2', a.id, now)).toBe(false);
    expect(await s.dismiss('u2', a.id, now)).toBe('not_found');
    expect(await s.markRead('u1', a.id, now)).toBe(true);
    expect(await s.markRead('u1', a.id, now)).toBe(false);
  });

  it('purge deletes items created before the cut-off', async () => {
    const s = new MemoryInboxStore();
    await s.insert(item({ createdAt: new Date(now.getTime() - 31 * DAY) }));
    await s.insert(item());
    expect(await s.purge(new Date(now.getTime() - 30 * DAY))).toBe(1);
  });
});

describe('MemoryInboxStore dedupe', () => {
  it('a second item with the same dedupe key is refused (null)', async () => {
    const s = new MemoryInboxStore();
    expect(await s.insert(item({ dedupeKey: 'daily_reminder:2026-12-13' }))).not.toBeNull();
    expect(await s.insert(item({ dedupeKey: 'daily_reminder:2026-12-13' }))).toBeNull();
    expect(await s.insert(item({ dedupeKey: 'daily_reminder:2026-12-13', userId: 'u2' }))).not.toBeNull();
    expect(await s.insert(item({ dedupeKey: null }))).not.toBeNull();
    expect(await s.insert(item({ dedupeKey: null }))).not.toBeNull();
  });
});
