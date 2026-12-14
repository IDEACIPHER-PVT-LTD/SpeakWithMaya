import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AdminSendsService } from './admin-sends.service.js';
import { MemoryNotificationAdminStore } from './notification-admin-store.memory.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { InboxService } from './inbox.service.js';
import { NotificationsService } from './notifications.service.js';
import { RecurringMessagesService, type RecurringInput } from './recurring-messages.service.js';

// Monday 14 Dec 2026, 18:00 Colombo.
const MON_1800 = new Date('2026-12-14T12:30:00Z');
const DAY = 86_400_000;

function setup() {
  const clock = { now: MON_1800 };
  const admin = new MemoryNotificationAdminStore();
  const store = new MemoryNotificationStore();
  const events = { isOnline: () => false, notifyUser: () => {} };
  const inboxStore = new MemoryInboxStore();
  const notifications = new NotificationsService(store, { send: async () => [] }, new InboxService(inboxStore, events as any, () => clock.now), events as any, () => clock.now);
  const sends = new AdminSendsService(store, admin, notifications, () => clock.now);
  const svc = new RecurringMessagesService(admin, sends, () => clock.now);
  const old = new Date(MON_1800.getTime() - 60 * DAY);
  admin.learners = [
    { id: 'sl', plan: 'starter', phone: null, signedUpAt: old },
    { id: 'uk', plan: 'premium', phone: null, signedUpAt: old },
  ];
  store.phones.set('sl', '+94771234567');
  store.phones.set('uk', '+447700900123');
  return { clock, admin, store, inboxStore, sends, svc };
}

const input = (o: Partial<RecurringInput> = {}): RecurringInput => ({
  name: 'Evening practice',
  si: { title: 'අද chat කරමුද?', body: 'විනාඩි 5ක් ඇති.' },
  en: { title: 'Chat today?', body: 'Five minutes is enough.' },
  link: '/dashboard',
  kind: 'news',
  audience: { kind: 'all', plan: 'all' },
  frequency: 'daily',
  hour: 18,
  weekday: null,
  monthDay: null,
  enabled: true,
  ...o,
});

describe('RecurringMessagesService', () => {
  it('saves, lists, changes and deletes an automatic message', async () => {
    const { svc } = setup();
    const r = await svc.create(input(), 'admin');
    expect(await svc.list()).toEqual([expect.objectContaining({ id: r.id, name: 'Evening practice', frequency: 'daily', hour: 18, enabled: true, lastRunOn: null })]);
    await svc.update(r.id, input({ name: 'Morning', hour: 9 }), 'admin');
    expect((await svc.list())[0]).toMatchObject({ name: 'Morning', hour: 9 });
    await svc.remove(r.id);
    expect(await svc.list()).toEqual([]);
    await expect(svc.remove(r.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a schedule that does not fit its frequency', async () => {
    const { svc } = setup();
    await expect(svc.create(input({ frequency: 'weekly', weekday: null }), 'a')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create(input({ frequency: 'monthly', monthDay: 31 }), 'a')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create(input({ hour: 22 }), 'a')).rejects.toBeInstanceOf(BadRequestException);
    // Fields of other frequencies are cleared, not refused.
    const r = await svc.create(input({ frequency: 'daily', weekday: 3, monthDay: 5 }), 'a');
    expect((await svc.list()).find((x) => x.id === r.id)).toMatchObject({ weekday: null, monthDay: null });
  });

  it('a daily message goes once a day at its hour, as a send in the history', async () => {
    const { svc, admin, clock } = setup();
    const r = await svc.create(input(), 'admin');
    clock.now = new Date(MON_1800.getTime() - 30 * 60_000); // 17:30
    expect(await svc.runDue()).toBe(0);
    clock.now = MON_1800;
    expect(await svc.runDue()).toBe(1);
    expect(await svc.runDue()).toBe(0);
    expect(admin.sends).toHaveLength(1);
    expect(admin.sends[0]).toMatchObject({ recurringId: r.id, si: input().si, en: input().en, learners: 2, link: '/dashboard', kind: 'news' });
    clock.now = new Date(MON_1800.getTime() + DAY);
    expect(await svc.runDue()).toBe(1);
    expect(admin.sends).toHaveLength(2);
  });

  it('a message set to also go by email makes sends that are emailed', async () => {
    const { svc, admin, clock } = setup();
    await svc.create(input({ email: true }), 'admin');
    clock.now = MON_1800;
    await svc.runDue();
    expect(admin.sends[0].email).toBe(true);
    expect((await svc.list())[0].email).toBe(true);
  });

  it('weekly and monthly go only on their day', async () => {
    const { svc, clock } = setup();
    await svc.create(input({ frequency: 'weekly', weekday: 2 }), 'a'); // Tuesday
    await svc.create(input({ frequency: 'monthly', monthDay: 15 }), 'a');
    expect(await svc.runDue()).toBe(0); // Monday the 14th
    clock.now = new Date(MON_1800.getTime() + DAY); // Tuesday the 15th
    expect(await svc.runDue()).toBe(2);
  });

  it('a turned-off message does not go', async () => {
    const { svc } = setup();
    await svc.create(input({ enabled: false }), 'a');
    expect(await svc.runDue()).toBe(0);
  });

  it('each learner gets the language the setting gives them', async () => {
    const { svc, store, sends, inboxStore } = setup();
    store.languageMode = 'country';
    await svc.create(input(), 'a');
    await svc.runDue();
    await sends.processQueue();
    const byUser = Object.fromEntries(inboxStore.rows.map((r) => [r.userId, r.title]));
    expect(byUser).toEqual({ sl: 'අද chat කරමුද?', uk: 'Chat today?' });
  });

  it('two servers checking at once send it once', async () => {
    const { svc, admin, sends, clock } = setup();
    await svc.create(input(), 'a');
    const other = new RecurringMessagesService(admin, sends, () => clock.now);
    const [a, b] = await Promise.all([svc.runDue(), other.runDue()]);
    expect(a + b).toBe(1);
    expect(admin.sends).toHaveLength(1);
  });

  it('nobody matching: the day counts as done and nothing is recorded', async () => {
    const { svc, admin } = setup();
    await svc.create(input({ audience: { kind: 'active', days: 7, plan: 'all' } }), 'a'); // nobody has chatted
    expect(await svc.runDue()).toBe(0);
    expect(admin.sends).toHaveLength(0);
    expect((await svc.list())[0].lastRunOn).toBe('2026-12-14');
  });
});
