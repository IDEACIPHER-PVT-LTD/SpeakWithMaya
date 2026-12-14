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

class FakeEmail {
  queued: Array<{ userId: string; kind: string; payload: Record<string, unknown>; key: string }> = [];
  async enqueue(userId: string, kind: 'admin_news' | 'admin_offer', payload: Record<string, unknown>, key: string): Promise<void> {
    if (!this.queued.some((q) => q.key === key)) this.queued.push({ userId, kind, payload, key });
  }
  async outboxStats(prefix: string) {
    const n = this.queued.filter((q) => q.key.startsWith(prefix)).length;
    return { queued: 0, sent: n, skipped: 0, failed: 0 };
  }
}

function setup(opts: { batch?: number } = {}) {
  const clock = { now: NOW };
  const admin = new MemoryNotificationAdminStore();
  const store = new MemoryNotificationStore();
  const sender = new Sender();
  const events = { isOnline: () => false, notifyUser: () => {} };
  const inboxStore = new MemoryInboxStore();
  const notifications = new NotificationsService(store, sender, new InboxService(inboxStore, events as any, () => clock.now), events as any, () => clock.now);
  /** A fresh service on the same database: what a server restart looks like. */
  const email = new FakeEmail();
  const restart = () => new AdminSendsService(store, admin, notifications, () => clock.now, opts.batch, email);
  const svc = restart();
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
  return { admin, store, sender, inboxStore, svc, restart, clock, notifications, email };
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
    const r = await svc.send({ si: { title: 'New voices', body: 'Try them' }, en: null, link: '/roadmap', kind: 'news', audience: { kind: 'inactive', days: 7, plan: 'all' } }, 'admin');
    await svc.processQueue();
    expect(r.learners).toBe(1);
    expect(admin.sends[0]).toMatchObject({ id: r.id, si: { title: 'New voices' }, en: null, learners: 1, kind: 'news' });
    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0]).toMatchObject({ title: 'New voices', body: 'Try them', link: '/roadmap' });
    expect(inboxStore.rows[0]).toMatchObject({ type: 'admin_custom', surface: 'foryou', title: 'New voices', cta: 'Open', action: { kind: 'route', target: '/roadmap' } });
    expect(store.log[0]).toMatchObject({ type: 'admin_custom', category: 'progress' });
  });

  it('an offer is sent under offers, so only learners who allowed offers get the push', async () => {
    const { svc, store, sender, inboxStore } = setup();
    await store.upsertDevice('starter-away', 'web', 'tok-1');
    await svc.send({ si: { title: '20% off', body: 'This week' }, en: null, link: null, kind: 'offer', audience: { kind: 'user', userId: 'starter-away' } }, 'admin');
    await svc.processQueue();
    expect(sender.calls).toHaveLength(0);
    expect(store.log[0]).toMatchObject({ category: 'offers', status: 'skipped:opted_out' });
    expect(inboxStore.rows[0]).toMatchObject({ title: '20% off', cta: null, action: null });
  });

  it('sending the same message twice reaches the learner twice (each send is its own message)', async () => {
    const { svc, inboxStore } = setup();
    const a = { si: { title: 'Hi', body: 'There' }, en: null, link: null, kind: 'news' as const, audience: { kind: 'user' as const, userId: 'starter-away' } };
    await svc.send(a, 'admin');
    await svc.send(a, 'admin');
    await svc.processQueue();
    expect(inboxStore.rows).toHaveLength(2);
  });

  it('history lists sends newest first with their numbers', async () => {
    const { svc, admin } = setup();
    const r = await svc.send({ si: { title: 'Hi', body: 'There' }, en: null, link: null, kind: 'news', audience: { kind: 'all', plan: 'all' } }, 'admin');
    await svc.processQueue();
    admin.stats.set(r.id, { pushed: 2, opened: 1 });
    const h = await svc.history();
    expect(h[0]).toMatchObject({ id: r.id, learners: 4, pushed: 2, opened: 1 });
  });
});

describe('AdminSendsService queue', () => {
  const news = (audience: any = { kind: 'all', plan: 'all' }) => ({ si: { title: 'Hi', body: 'There' }, en: null, link: null, kind: 'news' as const, audience });

  it('sending only queues: nothing is delivered until the queue runs', async () => {
    const { svc, admin, inboxStore } = setup();
    const r = await svc.send(news(), 'admin');
    expect(admin.targets.filter((t) => t.sendId === r.id && t.status === 'pending')).toHaveLength(4);
    expect(inboxStore.rows).toHaveLength(0);
    expect((await svc.history())[0]).toMatchObject({ learners: 4, waiting: 4, delivered: 0 });
  });

  it('after a restart, the next server delivers what was still waiting', async () => {
    const { svc, restart, inboxStore } = setup();
    await svc.send(news(), 'admin');
    const next = restart();
    expect(await next.processQueue()).toMatchObject({ delivered: 4 });
    expect(inboxStore.rows).toHaveLength(4);
    expect((await next.history())[0]).toMatchObject({ waiting: 0, delivered: 4 });
  });

  it('works through a large send in batches', async () => {
    const { svc, admin, inboxStore } = setup({ batch: 3 });
    admin.learners = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, plan: 'starter', phone: null, signedUpAt: new Date(0) }));
    await svc.send(news(), 'admin');
    expect(await svc.processQueue()).toMatchObject({ delivered: 10 });
    expect(inboxStore.rows).toHaveLength(10);
  });

  it('a learner left half-sent by a stopped server is retried after 10 minutes, and gets the message once', async () => {
    const { svc, restart, admin, inboxStore, clock } = setup();
    const r = await svc.send(news({ kind: 'user', userId: 'starter-away' }), 'admin');
    await svc.processQueue(); // delivered…
    const t = admin.targets.find((x) => x.sendId === r.id)!;
    t.status = 'sending'; // …but the server stopped before marking it done
    t.claimedAt = clock.now;
    clock.now = new Date(NOW.getTime() + 5 * 60_000);
    await restart().processQueue();
    expect(t.status).toBe('sending'); // another server may still be on it
    clock.now = new Date(NOW.getTime() + 11 * 60_000);
    await restart().processQueue();
    expect(t.status).toBe('done');
    expect(inboxStore.rows).toHaveLength(1);
  });

  it('while notifications are paused the queue waits, and continues after resume', async () => {
    const { svc, store, inboxStore } = setup();
    await svc.send(news(), 'admin');
    await store.setKillSwitch(true);
    expect(await svc.processQueue()).toMatchObject({ delivered: 0, paused: true });
    expect(inboxStore.rows).toHaveLength(0);
    await store.setKillSwitch(false);
    expect(await svc.processQueue()).toMatchObject({ delivered: 4 });
  });

  it('a message still waiting after 7 days is dropped, not sent late', async () => {
    const { svc, admin, inboxStore, clock } = setup();
    const r = await svc.send(news(), 'admin');
    clock.now = new Date(NOW.getTime() + 7 * DAY + 1);
    await svc.processQueue();
    expect(inboxStore.rows).toHaveLength(0);
    expect(admin.targets.filter((t) => t.sendId === r.id).every((t) => t.status === 'expired')).toBe(true);
    expect((await svc.history())[0]).toMatchObject({ expired: 4, waiting: 0 });
  });

  it('a delivery that throws is marked failed and the rest still go', async () => {
    const { svc, notifications, inboxStore } = setup();
    const real = notifications.notify.bind(notifications);
    notifications.notify = async (u, i) => {
      if (u === 'starter-new') throw new Error('db down');
      return real(u, i);
    };
    await svc.send(news(), 'admin');
    expect(await svc.processQueue()).toMatchObject({ delivered: 3, failed: 1 });
    expect(inboxStore.rows).toHaveLength(3);
    expect((await svc.history())[0]).toMatchObject({ failed: 1, delivered: 3 });
  });

  it('two servers running the queue at once deliver each learner once', async () => {
    const { svc, restart, inboxStore, sender, store } = setup();
    for (const u of ['starter-active', 'starter-away', 'premium-active', 'starter-new']) await store.upsertDevice(u, 'web', `tok-${u}`);
    await svc.send(news(), 'admin');
    await Promise.all([svc.processQueue(), restart().processQueue()]);
    expect(inboxStore.rows).toHaveLength(4);
    expect(sender.calls).toHaveLength(4);
  });
});

describe('AdminSendsService languages', () => {
  const both = { si: { title: 'සුබ දවසක්', body: 'අලුත් දේවල්' }, en: { title: 'Good day', body: 'New things' }, link: null, kind: 'news' as const };

  it('by country, each learner gets the language of their phone number', async () => {
    const { svc, store, inboxStore } = setup();
    store.languageMode = 'country';
    store.phones.set('starter-active', '+94771111111');
    store.phones.set('premium-active', '+447700900123');
    await svc.send({ ...both, audience: { kind: 'active', days: 7, plan: 'all' } }, 'admin');
    await svc.processQueue();
    const byUser = Object.fromEntries(inboxStore.rows.map((r) => [r.userId, r.title]));
    expect(byUser).toEqual({ 'starter-active': 'සුබ දවසක්', 'premium-active': 'Good day' });
  });

  it('pushes go out in the learner language too', async () => {
    const { svc, store, sender } = setup();
    store.languageMode = 'en';
    await store.upsertDevice('starter-away', 'web', 'tok-1');
    await svc.send({ ...both, audience: { kind: 'user', userId: 'starter-away' } }, 'admin');
    await svc.processQueue();
    expect(sender.calls[0]).toMatchObject({ title: 'Good day', body: 'New things' });
  });

  it('a message written in one language reaches everyone in it if the setting changes later', async () => {
    const { svc, store, inboxStore } = setup();
    await svc.send({ si: both.si, en: null, link: null, kind: 'news', audience: { kind: 'user', userId: 'starter-away' } }, 'admin');
    store.languageMode = 'en';
    await svc.processQueue();
    expect(inboxStore.rows[0].title).toBe('සුබ දවසක්');
  });

  it('a message with one text reaches everyone as typed, whatever the language setting', async () => {
    const { svc, store, inboxStore } = setup();
    store.languageMode = 'country';
    store.phones.set('starter-active', '+94771111111');
    store.phones.set('premium-active', '+447700900123');
    await svc.send({ si: { title: 'Hello all', body: 'Same for everyone' }, en: null, link: null, kind: 'news', audience: { kind: 'active', days: 7, plan: 'all' } }, 'admin');
    await svc.processQueue();
    expect(inboxStore.rows.map((r) => r.title)).toEqual(['Hello all', 'Hello all']);
  });
});

describe('AdminSendsService email', () => {
  const both = { si: { title: 'සුබ දවසක්', body: 'අලුත් පාඩම්' }, en: { title: 'New lessons', body: 'Try them today' } };

  it('with "Also send by email", every learner also gets an email, in English when there is an English text', async () => {
    const { svc, email, admin } = setup();
    const r = await svc.send({ ...both, link: '/roadmap', kind: 'news', email: true, audience: { kind: 'all', plan: 'all' } }, 'admin');
    await svc.processQueue();
    expect(admin.sends[0].email).toBe(true);
    expect(email.queued).toHaveLength(4);
    expect(email.queued[0]).toEqual({ userId: email.queued[0].userId, kind: 'admin_news', payload: { title: 'New lessons', body: 'Try them today', link: '/roadmap' }, key: `admin/${r.id}/${email.queued[0].userId}` });
  });

  it('an offer goes as an offer email, and a one-text message as typed', async () => {
    const { svc, email } = setup();
    await svc.send({ si: { title: '20% off', body: 'This week' }, en: null, link: null, kind: 'offer', email: true, audience: { kind: 'user', userId: 'starter-away' } }, 'admin');
    await svc.processQueue();
    expect(email.queued).toEqual([{ userId: 'starter-away', kind: 'admin_offer', payload: { title: '20% off', body: 'This week', link: null }, key: expect.stringMatching(/^admin\/.+\/starter-away$/) }]);
  });

  it('sends no email unless asked', async () => {
    const { svc, email } = setup();
    await svc.send({ ...both, link: null, kind: 'news', audience: { kind: 'all', plan: 'all' } }, 'admin');
    await svc.processQueue();
    expect(email.queued).toHaveLength(0);
  });

  it('history shows how the emails went, only for sends that had email', async () => {
    const { svc } = setup();
    const a = await svc.send({ ...both, link: null, kind: 'news', email: true, audience: { kind: 'all', plan: 'all' } }, 'admin');
    const b = await svc.send({ ...both, link: null, kind: 'news', audience: { kind: 'all', plan: 'all' } }, 'admin');
    await svc.processQueue();
    const h = await svc.history();
    expect(h.find((x) => x.id === a.id)?.emails).toEqual({ queued: 0, sent: 4, skipped: 0, failed: 0 });
    expect(h.find((x) => x.id === b.id)?.emails).toBeNull();
  });
});
