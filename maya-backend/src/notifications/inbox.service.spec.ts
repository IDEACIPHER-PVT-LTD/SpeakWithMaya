import { describe, expect, it } from 'vitest';
import { InboxService } from './inbox.service.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import type { NewInboxItem } from './inbox-store.js';

const NOW = new Date('2026-12-13T10:00:00Z');
const DAY = 24 * 3_600_000;

function spyEvents() {
  const sent: { userId: string; type: string; extra: Record<string, unknown> }[] = [];
  return {
    sent,
    notifyUser: (userId: string, type: string, extra: Record<string, unknown> = {}) => sent.push({ userId, type, extra }),
    isOnline: () => false,
  };
}

function setup() {
  const store = new MemoryInboxStore();
  const events = spyEvents();
  const svc = new InboxService(store, events as any, () => NOW);
  return { store, events, svc };
}

const item = (over: Partial<NewInboxItem> = {}): NewInboxItem => ({
  userId: 'u1',
  type: 'daily_reminder',
  category: 'reminders',
  surface: 'bell',
  priority: 0,
  title: 'T',
  body: 'B',
  cta: null,
  action: null,
  groupKey: 'maya-daily_reminder',
  logId: null,
  payload: null,
  createdAt: NOW,
  expiresAt: null,
  ...over,
});

describe('InboxService', () => {
  it('add stores the item and emits notification.new to the learner', async () => {
    const { svc, events } = setup();
    const dto = (await svc.add(item()))!;
    expect(dto).toMatchObject({ title: 'T', read: false, dismissed: false, createdAt: NOW.toISOString(), expiresAt: null });
    expect(events.sent).toEqual([{ userId: 'u1', type: 'notification.new', extra: { item: dto } }]);
  });

  it('read emits notification.changed only when something changed', async () => {
    const { svc, events } = setup();
    const dto = (await svc.add(item()))!;
    events.sent.length = 0;
    await svc.read('u1', dto.id);
    await svc.read('u1', dto.id);
    expect(events.sent).toEqual([{ userId: 'u1', type: 'notification.changed', extra: { ids: [dto.id], read: true } }]);
  });

  it('readAll emits one event with every changed id', async () => {
    const { svc, events } = setup();
    const a = (await svc.add(item()))!;
    const b = (await svc.add(item()))!;
    events.sent.length = 0;
    await svc.readAll('u1');
    await svc.readAll('u1');
    expect(events.sent).toEqual([{ userId: 'u1', type: 'notification.changed', extra: { ids: [a.id, b.id], read: true } }]);
  });

  it("dismiss of an urgent item returns 'urgent' and emits nothing", async () => {
    const { svc, events } = setup();
    const dto = (await svc.add(item({ surface: 'urgent' })))!;
    events.sent.length = 0;
    expect(await svc.dismiss('u1', dto.id)).toBe('urgent');
    expect(events.sent).toEqual([]);
    const other = (await svc.add(item({ surface: 'foryou' })))!;
    events.sent.length = 0;
    expect(await svc.dismiss('u1', other.id)).toBe('ok');
    expect(events.sent).toEqual([{ userId: 'u1', type: 'notification.changed', extra: { ids: [other.id], dismissed: true } }]);
  });

  it('list counts unread items only', async () => {
    const { svc } = setup();
    const a = (await svc.add(item()))!;
    await svc.add(item());
    await svc.read('u1', a.id);
    const view = await svc.list('u1');
    expect(view.items).toHaveLength(2);
    expect(view.unread).toBe(1);
  });

  it('resolve emits the resolved ids', async () => {
    const { svc, events } = setup();
    const a = (await svc.add(item({ surface: 'urgent', groupKey: 'maya-maintenance' })))!;
    events.sent.length = 0;
    await svc.resolve('u1', 'maya-maintenance');
    expect(events.sent).toEqual([{ userId: 'u1', type: 'notification.changed', extra: { ids: [a.id], resolved: true } }]);
    expect((await svc.list('u1')).items).toEqual([]);
  });

  it('purge removes items older than 30 days', async () => {
    const { svc, store } = setup();
    await svc.add(item({ createdAt: new Date(NOW.getTime() - 31 * DAY) }));
    await svc.add(item());
    expect(await svc.purge(NOW)).toBe(1);
    expect(store.rows).toHaveLength(1);
  });
});
