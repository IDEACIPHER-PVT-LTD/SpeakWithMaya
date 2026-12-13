import { describe, expect, it } from 'vitest';
import { AdminSendsService } from './admin-sends.service.js';
import { MemoryNotificationAdminStore } from './notification-admin-store.memory.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { InboxService } from './inbox.service.js';
import { NotificationsService } from './notifications.service.js';
import { decide, type PolicyInput } from './notification-policy.js';
import type { DeviceResult, PushMessage, PushSender } from './senders/push-sender.js';

const NOW = new Date('2026-12-13T06:30:00Z'); // 12:00 Colombo
const DAY = 86_400_000;
const POLICY: PolicyInput = {
  now: NOW,
  userId: 'x',
  type: 'admin_custom',
  category: 'progress',
  cooldownHours: 0,
  prefs: { reminders: true, progress: true, offers: false, offersConsentAt: null },
  recent: [],
  killSwitch: false,
  lastPracticeAt: null,
};

class Sender implements PushSender {
  calls: PushMessage[] = [];
  async send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    this.calls.push(msg);
    return tokens.map((token) => ({ token, ok: true, dead: false }));
  }
}

function setup() {
  const admin = new MemoryNotificationAdminStore();
  const store = new MemoryNotificationStore();
  const sender = new Sender();
  const events = { isOnline: () => false, notifyUser: () => {} };
  const inboxStore = new MemoryInboxStore();
  const notifications = new NotificationsService(store, sender, new InboxService(inboxStore, events as any, () => NOW), events as any, () => NOW);
  const svc = new AdminSendsService(store, admin, notifications, () => NOW);
  const old = new Date(NOW.getTime() - 60 * DAY);
  admin.learners = [
    { id: 'starter-active', plan: 'starter', phone: '+94771111111', signedUpAt: old },
    { id: 'starter-away', plan: 'starter', phone: '+94772222222', signedUpAt: old },
    { id: 'premium-active', plan: 'premium', phone: null, signedUpAt: old },
    { id: 'starter-new', plan: 'starter', phone: null, signedUpAt: new Date(NOW.getTime() - DAY) },
  ];
  const chat = [{ startTime: new Date(NOW.getTime() - DAY), durationSeconds: 300 }];
  store.sessions.set('starter-active', chat);
  store.sessions.set('premium-active', chat);
  store.sessions.set('starter-away', [{ startTime: new Date(NOW.getTime() - 20 * DAY), durationSeconds: 300 }]);
  return { admin, store, sender, inboxStore, svc };
}

describe('AdminSendsService audiences', () => {
  it('everyone, or everyone on one plan', async () => {
    const { svc } = setup();
    expect((await svc.audienceIds({ kind: 'all', plan: 'all' })).sort()).toEqual(['premium-active', 'starter-active', 'starter-away', 'starter-new']);
    expect(await svc.audienceIds({ kind: 'all', plan: 'premium' })).toEqual(['premium-active']);
  });

  it('active in the last N days, by plan', async () => {
    const { svc } = setup();
    expect((await svc.audienceIds({ kind: 'active', days: 7, plan: 'all' })).sort()).toEqual(['premium-active', 'starter-active']);
    expect(await svc.audienceIds({ kind: 'active', days: 7, plan: 'starter' })).toEqual(['starter-active']);
  });

  it('away N+ days: signed up before then and no chat since, so a brand-new learner is left out', async () => {
    const { svc } = setup();
    expect(await svc.audienceIds({ kind: 'inactive', days: 7, plan: 'all' })).toEqual(['starter-away']);
  });

  it('one learner', async () => {
    const { svc } = setup();
    expect(await svc.audienceIds({ kind: 'user', userId: 'starter-away' })).toEqual(['starter-away']);
  });
});

describe('AdminSendsService.send', () => {
  it('no learner is held back from an admin message (holdout is for automatic messages only)', () => {
    for (let i = 0; i < 200; i++) expect(decide({ ...POLICY, userId: `learner-${i}` }).send).toBe(true);
  });

  it('records the send, gives each learner an in-app item and a push with the typed text', async () => {
    const { svc, admin, store, sender, inboxStore } = setup();
    await store.upsertDevice('starter-away', 'web', 'tok-1');
    const r = await svc.send({ title: 'New voices', body: 'Try them', link: '/roadmap', kind: 'news', audience: { kind: 'inactive', days: 7, plan: 'all' } }, 'admin');
    await svc.idle();
    expect(r.learners).toBe(1);
    expect(admin.sends[0]).toMatchObject({ id: r.id, title: 'New voices', learners: 1, kind: 'news' });
    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0]).toMatchObject({ title: 'New voices', body: 'Try them', link: '/roadmap' });
    expect(inboxStore.rows[0]).toMatchObject({ type: 'admin_custom', surface: 'foryou', title: 'New voices', cta: 'Open', action: { kind: 'route', target: '/roadmap' } });
    expect(store.log[0]).toMatchObject({ type: 'admin_custom', category: 'progress' });
  });

  it('an offer is sent under offers, so only learners who allowed offers get the push', async () => {
    const { svc, store, sender, inboxStore } = setup();
    await store.upsertDevice('starter-away', 'web', 'tok-1');
    await svc.send({ title: '20% off', body: 'This week', link: null, kind: 'offer', audience: { kind: 'user', userId: 'starter-away' } }, 'admin');
    await svc.idle();
    expect(sender.calls).toHaveLength(0);
    expect(store.log[0]).toMatchObject({ category: 'offers', status: 'skipped:opted_out' });
    expect(inboxStore.rows[0]).toMatchObject({ title: '20% off', cta: null, action: null });
  });

  it('sending the same message twice to one learner adds one item (each send has its own key)', async () => {
    const { svc, inboxStore } = setup();
    const a = { title: 'Hi', body: 'There', link: null, kind: 'news' as const, audience: { kind: 'user' as const, userId: 'starter-away' } };
    await svc.send(a, 'admin');
    await svc.send(a, 'admin');
    await svc.idle();
    expect(inboxStore.rows).toHaveLength(2);
  });

  it('history lists sends newest first with their numbers', async () => {
    const { svc, admin } = setup();
    const r = await svc.send({ title: 'Hi', body: 'There', link: null, kind: 'news', audience: { kind: 'all', plan: 'all' } }, 'admin');
    await svc.idle();
    admin.stats.set(r.id, { pushed: 2, opened: 1 });
    const h = await svc.history();
    expect(h[0]).toMatchObject({ id: r.id, learners: 4, pushed: 2, opened: 1 });
  });
});
