import { describe, expect, it } from 'vitest';
import { NotificationsService } from './notifications.service.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import type { DeviceResult, PushMessage, PushSender } from './senders/push-sender.js';
import { inHoldout } from './notification-policy.js';
import { InboxService } from './inbox.service.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { expiryFor } from './messages.js';

// 12:00 Colombo, daytime.
const NOON = new Date('2026-12-12T06:30:00Z');
const MSG: PushMessage = { title: 'Hi', body: 'Practice time', link: '/dashboard' };

class ScriptedSender implements PushSender {
  calls: { tokens: string[]; msg: PushMessage }[] = [];
  constructor(private readonly outcome: (token: string) => Omit<DeviceResult, 'token'> = () => ({ ok: true, dead: false })) {}
  async send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    this.calls.push({ tokens, msg });
    return tokens.map((token) => ({ token, ...this.outcome(token) }));
  }
}

function userNotHeldOut(type: string): string {
  for (let i = 0; i < 1000; i++) if (!inHoldout(`learner-${i}`, type)) return `learner-${i}`;
  throw new Error('none');
}
const U = userNotHeldOut('daily_reminder');

/** The service with an empty inbox and nobody online. */
function service(store: MemoryNotificationStore, sender: PushSender, clock: () => Date) {
  const events = { isOnline: () => false, notifyUser: () => {} };
  return new NotificationsService(store, sender, new InboxService(new MemoryInboxStore(), events as any, clock), events as any, clock);
}

function setup(sender = new ScriptedSender(), now = NOON, online = false) {
  const store = new MemoryNotificationStore();
  const events = { isOnline: () => online, notifyUser: () => {} };
  const inboxStore = new MemoryInboxStore();
  const inbox = new InboxService(inboxStore, events as any, () => now);
  const svc = new NotificationsService(store, sender, inbox, events as any, () => now);
  return { store, sender, svc, inbox, inboxStore };
}

describe('NotificationsService devices', () => {
  it('moves a token to the learner who registered it last (shared browser)', async () => {
    const { store, svc } = setup();
    await svc.registerDevice('alice', 'web', 'tok-1');
    await svc.registerDevice('bob', 'web', 'tok-1');
    expect(await store.listTokens('alice')).toEqual([]);
    expect(await store.listTokens('bob')).toEqual(['tok-1']);
  });

  it('keeps the app version the device registered with', async () => {
    const { store, svc } = setup();
    await svc.registerDevice('alice', 'android', 'tok-1', '1.0.3');
    expect(store.devices.get('tok-1')).toMatchObject({ userId: 'alice', platform: 'android', appVersion: '1.0.3' });
  });

  it('unregister only removes the caller’s own token', async () => {
    const { store, svc } = setup();
    await svc.registerDevice('alice', 'web', 'tok-1');
    await svc.unregisterDevice('bob', 'tok-1');
    expect(await store.listTokens('alice')).toEqual(['tok-1']);
    await svc.unregisterDevice('alice', 'tok-1');
    expect(await store.listTokens('alice')).toEqual([]);
  });
});

describe('NotificationsService preferences', () => {
  it('returns defaults when nothing is saved: reminders and progress on, offers off', async () => {
    const { svc } = setup();
    expect(await svc.getPreferences(U)).toEqual({ reminders: true, progress: true, offers: false, offersConsentAt: null, reminderHour: null });
  });

  it('turning offers on records when and where consent was given', async () => {
    const { svc } = setup();
    const p = await svc.updatePreferences(U, { offers: true }, 'soft_ask');
    expect(p.offers).toBe(true);
    expect(p.offersConsentAt).toBe(NOON.toISOString());
    const row = await (svc as any).store.getPrefs(U);
    expect(row.offersConsentSource).toBe('soft_ask');
  });

  it('turning offers off keeps the earlier consent record but stops offers', async () => {
    const { svc } = setup();
    await svc.updatePreferences(U, { offers: true }, 'settings');
    const p = await svc.updatePreferences(U, { offers: false }, 'settings');
    expect(p.offers).toBe(false);
    expect(p.offersConsentAt).toBe(NOON.toISOString());
  });

  it('turning offers on again refreshes the consent time', async () => {
    const { svc, store } = setup();
    await svc.updatePreferences(U, { offers: true }, 'settings');
    await svc.updatePreferences(U, { offers: false }, 'settings');
    const later = service(store, new ScriptedSender(), () => new Date('2026-12-14T06:30:00Z'));
    const p = await later.updatePreferences(U, { offers: true }, 'settings');
    expect(p.offersConsentAt).toBe('2026-12-14T06:30:00.000Z');
  });

  it('keeps fields not in the patch', async () => {
    const { svc } = setup();
    await svc.updatePreferences(U, { reminderHour: 19 }, 'settings');
    const p = await svc.updatePreferences(U, { progress: false }, 'settings');
    expect(p).toMatchObject({ reminders: true, progress: false, reminderHour: 19 });
  });
});

describe('NotificationsService.sendToUser', () => {
  const n = { type: 'daily_reminder', category: 'reminders' as const, cooldownHours: 20, message: MSG, expiresAt: new Date('2026-12-12T18:30:00Z') }; // midnight Colombo

  it('sends to every device, deletes dead tokens and logs one sent row', async () => {
    const sender = new ScriptedSender((t) => (t === 'dead' ? { ok: false, dead: true } : { ok: true, dead: false }));
    const { store, svc } = setup(sender);
    await svc.registerDevice(U, 'web', 'alive');
    await svc.registerDevice(U, 'android', 'dead');
    const r = await svc.sendToUser(U, n);
    expect(r.status).toBe('sent');
    expect(sender.calls[0].tokens.sort()).toEqual(['alive', 'dead']);
    expect(sender.calls[0].msg.data?.logId).toBe(r.logId);
    expect(await store.listTokens(U)).toEqual(['alive']);
    expect(store.log.find((l) => l.id === r.logId)).toMatchObject({ status: 'sent', deviceCount: 1, type: 'daily_reminder' });
  });

  it('logs failed when no device accepts it, without deleting live tokens', async () => {
    const sender = new ScriptedSender(() => ({ ok: false, dead: false }));
    const { store, svc } = setup(sender);
    await svc.registerDevice(U, 'web', 'tok');
    const r = await svc.sendToUser(U, n);
    expect(r.status).toBe('failed');
    expect(await store.listTokens(U)).toEqual(['tok']);
  });

  it('does not call the sender when the policy says no, and logs the reason', async () => {
    const sender = new ScriptedSender();
    const { store, svc } = setup(sender, new Date('2026-12-12T16:00:00Z')); // 21:30 Colombo
    await svc.registerDevice(U, 'web', 'tok');
    const r = await svc.sendToUser(U, n); // expires at midnight, before quiet hours end
    expect(r.status).toBe('skipped:expired');
    expect(sender.calls).toHaveLength(0);
    expect(store.log).toHaveLength(1);
  });

  it('logs skipped:no_device when the learner has no device', async () => {
    const { store, svc } = setup();
    const r = await svc.sendToUser(U, n);
    expect(r.status).toBe('skipped:no_device');
    expect(store.log[0].status).toBe('skipped:no_device');
  });

  it('uses the latest practice time for the 2-hour rule', async () => {
    const { store, svc } = setup();
    await svc.registerDevice(U, 'web', 'tok');
    store.practice.set(U, new Date(NOON.getTime() - 30 * 60_000));
    expect((await svc.sendToUser(U, n)).status).toBe('skipped:recently_active');
  });

  it('sends once when the same dedupe key is used twice', async () => {
    const sender = new ScriptedSender();
    const { store, svc } = setup(sender);
    await svc.registerDevice(U, 'web', 'tok');
    const first = await svc.sendToUser(U, { ...n, cooldownHours: 0, dedupeKey: 'daily_reminder:2026-12-12' });
    const second = await svc.sendToUser(U, { ...n, cooldownHours: 0, dedupeKey: 'daily_reminder:2026-12-12' });
    expect(first.status).toBe('sent');
    expect(second).toEqual({ logId: null, status: 'duplicate' });
    expect(sender.calls).toHaveLength(1);
    expect(store.log).toHaveLength(1);
  });

  it('a skip also claims the key', async () => {
    const sender = new ScriptedSender();
    const { store, svc } = setup(sender, new Date('2026-12-12T16:00:00Z')); // 21:30 Colombo
    await svc.registerDevice(U, 'web', 'tok');
    const first = await svc.sendToUser(U, { ...n, dedupeKey: 'k1' });
    const second = await svc.sendToUser(U, { ...n, dedupeKey: 'k1' });
    expect(first.status).toBe('skipped:expired');
    expect(second.status).toBe('duplicate');
    expect(store.log).toHaveLength(1);
  });

  it('finishes the log row even when removing dead tokens throws', async () => {
    const sender = new ScriptedSender(() => ({ ok: false, dead: true }));
    const { store, svc } = setup(sender);
    await svc.registerDevice(U, 'web', 'tok');
    store.deleteTokens = async () => {
      throw new Error('db down');
    };
    await expect(svc.sendToUser(U, n)).rejects.toThrow('db down');
    expect(store.log[0].status).toBe('failed');
  });

  it('a failed send releases the key so a later run can retry (FCM outage)', async () => {
    let up = false;
    const sender = new ScriptedSender(() => ({ ok: up, dead: false }));
    const { svc } = setup(sender);
    await svc.registerDevice(U, 'web', 'tok');
    expect((await svc.sendToUser(U, { ...n, cooldownHours: 0, dedupeKey: 'k' })).status).toBe('failed');
    up = true;
    expect((await svc.sendToUser(U, { ...n, cooldownHours: 0, dedupeKey: 'k' })).status).toBe('sent');
    expect((await svc.sendToUser(U, { ...n, cooldownHours: 0, dedupeKey: 'k' })).status).toBe('duplicate');
  });

  it('a recently_active skip does not claim the key, so a later run that day can still send', async () => {
    const sender = new ScriptedSender();
    const store = new MemoryNotificationStore();
    let now = NOON;
    const svc = service(store, sender, () => now);
    await svc.registerDevice(U, 'web', 'tok');
    store.practice.set(U, new Date(NOON.getTime() - 30 * 60_000)); // a short call 30 min ago
    expect((await svc.sendToUser(U, { ...n, dedupeKey: 'k' })).status).toBe('skipped:recently_active');
    now = new Date(NOON.getTime() + 2 * 3_600_000);
    expect((await svc.sendToUser(U, { ...n, dedupeKey: 'k' })).status).toBe('sent');
  });

  it('the kill switch stops reminders', async () => {
    const { svc } = setup();
    await svc.registerDevice(U, 'web', 'tok');
    await svc.setKillSwitch(true, 'admin');
    expect((await svc.sendToUser(U, n)).status).toBe('skipped:kill_switch');
  });
});

describe('NotificationsService.markEvent', () => {
  it('sets opened_at only on the caller’s own log row', async () => {
    const { store, svc } = setup();
    await svc.registerDevice(U, 'web', 'tok');
    const r = await svc.sendToUser(U, { type: 'renewal_soon', category: 'transactional', cooldownHours: 0, message: MSG, expiresAt: new Date(NOON.getTime() + 86_400_000) });
    const logId = r.logId!;
    await svc.markEvent('someone-else', logId, 'opened');
    expect(store.log[0].openedAt).toBeNull();
    await svc.markEvent(U, logId, 'opened');
    expect(store.log[0].openedAt?.toISOString()).toBe(NOON.toISOString());
  });
});

describe('NotificationsService quiet hours hold (Phase 2 alignment)', () => {
  const W = userNotHeldOut('weekly_summary');
  // Sunday 22:00 Colombo, then Monday 08:05 Colombo.
  const NIGHT = new Date('2026-12-13T16:30:00Z');
  const MORNING = new Date('2026-12-14T02:35:00Z');
  const weekly = {
    type: 'weekly_summary',
    category: 'progress' as const,
    cooldownHours: 144,
    message: { title: 'Week', body: 'Nice', link: '/history' },
    expiresAt: new Date(NIGHT.getTime() + 7 * 86_400_000),
    dedupeKey: 'weekly_summary:2026-12-13',
  };

  function clocked(sender = new ScriptedSender()) {
    const store = new MemoryNotificationStore();
    let now = NIGHT;
    const svc = service(store, sender, () => now);
    return { store, sender, svc, at: (d: Date) => (now = d) };
  }

  it('at 22:00 a message that lasts past 08:00 is held, then sent at 08:00 with ttl and tag', async () => {
    const { store, sender, svc, at } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    const held = await svc.sendToUser(W, weekly);
    expect(held.status).toBe('deferred');
    expect(sender.calls).toHaveLength(0);
    expect(store.log[0]).toMatchObject({
      status: 'deferred',
      sendAfter: new Date('2026-12-14T02:30:00Z'),
      dedupeKey: 'weekly_summary:2026-12-13',
    });
    at(MORNING);
    expect(await svc.sendDueDeferred(MORNING)).toEqual({ sent: 1, skipped: 0, expired: 0, failed: 0 });
    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0].msg).toMatchObject({ title: 'Week', tag: 'maya-weekly_summary', data: { logId: held.logId } });
    expect(sender.calls[0].msg.ttlSeconds).toBe(Math.floor((weekly.expiresAt.getTime() - MORNING.getTime()) / 1000));
    expect(store.log[0]).toMatchObject({ status: 'sent', deviceCount: 1, sentAt: MORNING });
  });

  it('a message expiring before 08:00 is dropped as skipped:expired', async () => {
    const { store, sender, svc } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    const r = await svc.sendToUser(W, { ...weekly, expiresAt: new Date('2026-12-13T18:30:00Z') });
    expect(r.status).toBe('skipped:expired');
    expect(store.log[0].dedupeKey).toBe('weekly_summary:2026-12-13');
    expect(sender.calls).toHaveLength(0);
  });

  it('a held message past its expiry at send time is marked expired', async () => {
    const { store, sender, svc, at } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    await svc.sendToUser(W, { ...weekly, expiresAt: new Date('2026-12-14T03:00:00Z') });
    const late = new Date('2026-12-14T03:05:00Z');
    at(late);
    expect(await svc.sendDueDeferred(late)).toEqual({ sent: 0, skipped: 0, expired: 1, failed: 0 });
    expect(store.log[0].status).toBe('expired');
    expect(sender.calls).toHaveLength(0);
  });

  it('a held message is not sent if the kill switch is on at 08:00', async () => {
    const { store, sender, svc, at } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    await svc.sendToUser(W, weekly);
    await svc.setKillSwitch(true, 'admin');
    at(MORNING);
    expect(await svc.sendDueDeferred(MORNING)).toEqual({ sent: 0, skipped: 1, expired: 0, failed: 0 });
    expect(store.log[0].status).toBe('skipped:kill_switch');
    expect(sender.calls).toHaveLength(0);
  });

  it('a held message is not sent if the learner turned reminders off', async () => {
    const { store, sender, svc, at } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    await svc.sendToUser(W, weekly);
    await svc.updatePreferences(W, { progress: false }, 'settings');
    at(MORNING);
    await svc.sendDueDeferred(MORNING);
    expect(store.log[0].status).toBe('skipped:opted_out');
    expect(sender.calls).toHaveLength(0);
  });

  it('a held message is sent once when two runs race', async () => {
    const { sender, svc, at } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    await svc.sendToUser(W, weekly);
    at(MORNING);
    const [a, b] = await Promise.all([svc.sendDueDeferred(MORNING), svc.sendDueDeferred(MORNING)]);
    expect(a.sent + b.sent).toBe(1);
    expect(sender.calls).toHaveLength(1);
  });

  it('billing is never held at night', async () => {
    const { sender, svc } = clocked();
    await svc.registerDevice(W, 'web', 'tok');
    const r = await svc.sendToUser(W, {
      type: 'renewal_soon',
      category: 'transactional',
      cooldownHours: 0,
      message: MSG,
      expiresAt: new Date(NIGHT.getTime() + 86_400_000),
    });
    expect(r.status).toBe('sent');
    expect(sender.calls).toHaveLength(1);
  });

  it('a daytime send carries ttl and tag', async () => {
    const { sender, svc } = setup();
    await svc.registerDevice(U, 'web', 'tok');
    await svc.sendToUser(U, { type: 'daily_reminder', category: 'reminders', cooldownHours: 0, message: MSG, expiresAt: new Date('2026-12-12T18:30:00Z') });
    expect(sender.calls[0].msg).toMatchObject({ tag: 'maya-daily_reminder', ttlSeconds: 12 * 3600 });
  });
});

describe('NotificationsService.premiumOffer (Phase 2 alignment)', () => {
  const DAY_MS = 86_400_000;
  function offerRows(store: MemoryNotificationStore, rows: { daysAgo: number; dismissed?: boolean; clicked?: boolean }[]) {
    for (const r of rows) {
      const at = new Date(NOON.getTime() - r.daysAgo * DAY_MS);
      store.log.push({
        id: `o-${r.daysAgo}`, userId: U, type: 'premium_offer', category: 'offers', channel: 'in_app', status: 'shown',
        deviceCount: 0, holdout: false, sentAt: at, openedAt: null,
        clickedAt: r.clicked ? at : null, dismissedAt: r.dismissed ? at : null,
      });
    }
  }

  it('shows the offer to a Starter learner and logs it in-app', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    const r = await svc.premiumOffer(U);
    expect(r.show).toBe(true);
    expect(store.log.find((l) => l.id === r.logId)).toMatchObject({
      type: 'premium_offer', category: 'offers', channel: 'in_app', status: 'shown', userId: U,
    });
  });

  it('hides it for 14 days after 3 dismissals in a row', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    offerRows(store, [{ daysAgo: 13, dismissed: true }, { daysAgo: 14, dismissed: true }, { daysAgo: 15, dismissed: true }]);
    expect(await svc.premiumOffer(U)).toEqual({ show: false });
    const later = setup();
    later.store.tiers.set(U, 'starter');
    offerRows(later.store, [{ daysAgo: 15, dismissed: true }, { daysAgo: 16, dismissed: true }, { daysAgo: 17, dismissed: true }]);
    expect((await later.svc.premiumOffer(U)).show).toBe(true);
  });

  it('after a pause ends, it takes 3 new dismissals to pause again', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    // Paused by 3 dismissals 20-18 days ago; shown again 2 days ago and dismissed once.
    offerRows(store, [{ daysAgo: 2, dismissed: true }, { daysAgo: 18, dismissed: true }, { daysAgo: 19, dismissed: true }, { daysAgo: 20, dismissed: true }]);
    expect((await svc.premiumOffer(U)).show).toBe(true);
  });

  it('three new dismissals after a pause pause it again', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    offerRows(store, [
      { daysAgo: 1, dismissed: true }, { daysAgo: 2, dismissed: true }, { daysAgo: 3, dismissed: true },
      { daysAgo: 18, dismissed: true }, { daysAgo: 19, dismissed: true }, { daysAgo: 20, dismissed: true },
    ]);
    expect(await svc.premiumOffer(U)).toEqual({ show: false });
  });

  it('two dismissals do not pause it', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    offerRows(store, [{ daysAgo: 1, dismissed: true }, { daysAgo: 2, dismissed: true }]);
    expect((await svc.premiumOffer(U)).show).toBe(true);
  });

  it('a click resets the count', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    offerRows(store, [{ daysAgo: 1, clicked: true }, { daysAgo: 2, dismissed: true }, { daysAgo: 3, dismissed: true }, { daysAgo: 4, dismissed: true }]);
    expect((await svc.premiumOffer(U)).show).toBe(true);
  });

  it('never shows it to Premium learners and logs nothing', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'premium');
    expect(await svc.premiumOffer(U)).toEqual({ show: false });
    expect(store.log).toHaveLength(0);
  });

  it('in-app offer rows do not count toward push caps', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    await svc.registerDevice(U, 'web', 'tok');
    await svc.premiumOffer(U);
    await svc.premiumOffer(U);
    store.log.forEach((l) => (l.status = 'sent')); // even if counted as sent, in-app rows stay out
    const r = await svc.sendToUser(U, {
      type: 'daily_reminder', category: 'reminders', cooldownHours: 0, message: MSG, expiresAt: new Date('2026-12-12T18:30:00Z'),
    });
    expect(r.status).toBe('sent');
  });

  it('dismissed events are recorded once', async () => {
    const { store, svc } = setup();
    store.tiers.set(U, 'starter');
    const { logId } = await svc.premiumOffer(U);
    await svc.markEvent(U, logId!, 'dismissed');
    expect(store.log[0].dismissedAt?.toISOString()).toBe(NOON.toISOString());
  });
});

describe('NotificationsService.notify', () => {
  const push = (now: Date) => ({
    type: 'daily_reminder',
    category: 'reminders' as const,
    cooldownHours: 20,
    message: MSG,
    dedupeKey: 'daily_reminder:2026-12-12',
    expiresAt: expiryFor('daily_reminder', now),
  });
  const input = (now = NOON) => ({ type: 'daily_reminder' as const, ctx: { streak: 0, daysAway: 0 }, push: push(now) });

  it('online: no push, item stored', async () => {
    const { svc, sender, store, inboxStore } = setup(new ScriptedSender(), NOON, true);
    await store.upsertDevice(U, 'web', 'tok-1');
    const r = await svc.notify(U, input());
    expect(r.push).toBe('in_app');
    expect(sender.calls).toHaveLength(0);
    expect(inboxStore.rows).toHaveLength(1);
    expect(store.log).toHaveLength(1);
    expect(store.log[0]).toMatchObject({ channel: 'in_app', status: 'in_app', type: 'daily_reminder' });
    expect(inboxStore.rows[0]).toMatchObject({ id: r.inboxId, logId: store.log[0].id, surface: 'bell', groupKey: 'maya-daily_reminder' });
  });

  it('online twice in the same day: the dedupe key stops a second item', async () => {
    const { svc, inboxStore } = setup(new ScriptedSender(), NOON, true);
    await svc.notify(U, input());
    const second = await svc.notify(U, input());
    expect(second.push).toBe('duplicate');
    expect(inboxStore.rows).toHaveLength(1);
  });

  it('offline with a device: push sent and the inbox item carries the log id', async () => {
    const { svc, sender, store, inboxStore } = setup();
    await store.upsertDevice(U, 'web', 'tok-1');
    const r = await svc.notify(U, input());
    expect(r.push).toBe('sent');
    expect(sender.calls).toHaveLength(1);
    const pushLog = store.log.find((l) => (l.channel ?? 'push') === 'push');
    expect(inboxStore.rows[0].logId).toBe(pushLog?.id);
    expect(inboxStore.rows[0].expiresAt).toEqual(push(NOON).expiresAt);
  });

  it('offline in quiet hours: push deferred, item still stored at once', async () => {
    const night = new Date('2026-12-12T16:30:00Z'); // 22:00 Colombo
    const { svc, store, sender, inboxStore } = setup(new ScriptedSender(), night);
    await store.upsertDevice(U, 'web', 'tok-1');
    const r = await svc.notify(U, {
      type: 'winback_3d',
      ctx: { streak: 0, daysAway: 3 },
      push: { ...push(night), type: 'winback_3d', dedupeKey: 'winback_3d:x', expiresAt: expiryFor('winback_3d', night) },
    });
    expect(r.push).toBe('deferred');
    expect(sender.calls).toHaveLength(0);
    expect(inboxStore.rows).toHaveLength(1);
  });

  it('markEvent opened marks the matching inbox item read', async () => {
    const { svc, store, inbox } = setup();
    await store.upsertDevice(U, 'web', 'tok-1');
    await svc.notify(U, input());
    expect((await inbox.list(U)).unread).toBe(1);
    const logId = store.log[0].id;
    await svc.markEvent(U, logId, 'opened');
    expect((await inbox.list(U)).unread).toBe(0);
  });

  it('push null: only the inbox item is created', async () => {
    const { svc, sender, store, inboxStore } = setup();
    await store.upsertDevice(U, 'web', 'tok-1');
    const r = await svc.notify(U, { type: 'admin_test', ctx: { streak: 0, daysAway: 0 }, push: null });
    expect(r.push).toBe('none');
    expect(sender.calls).toHaveLength(0);
    expect(inboxStore.rows).toHaveLength(1);
    expect(inboxStore.rows[0]).toMatchObject({ surface: 'toast', type: 'admin_test' });
  });
});

describe('NotificationsService.notify review fixes', () => {
  const push = (now: Date) => ({
    type: 'daily_reminder',
    category: 'reminders' as const,
    cooldownHours: 20,
    message: MSG,
    dedupeKey: 'daily_reminder:2026-12-12',
    expiresAt: expiryFor('daily_reminder', now),
  });
  const input = () => ({ type: 'daily_reminder' as const, ctx: { streak: 0, daysAway: 0 }, push: push(NOON) });

  it('a retried run after a recently_active skip adds no second item', async () => {
    const { svc, store, inboxStore } = setup();
    await store.upsertDevice(U, 'web', 'tok-1');
    store.practice.set(U, new Date(NOON.getTime() - 30 * 60_000)); // practised 30 min ago
    expect((await svc.notify(U, input())).push).toBe('skipped:recently_active');
    await svc.notify(U, input());
    expect(inboxStore.rows).toHaveLength(1);
  });

  it('a failed send retried later adds no second item', async () => {
    const { svc, store, inboxStore } = setup(new ScriptedSender(() => ({ ok: false, dead: false })));
    await store.upsertDevice(U, 'web', 'tok-1');
    expect((await svc.notify(U, input())).push).toBe('failed');
    await svc.notify(U, input());
    expect(inboxStore.rows).toHaveLength(1);
  });

  it('kill switch on: an online learner gets no item', async () => {
    const { svc, store, inboxStore } = setup(new ScriptedSender(), NOON, true);
    store.killSwitch = true;
    const r = await svc.notify(U, input());
    expect(r.push).toBe('skipped:kill_switch');
    expect(inboxStore.rows).toHaveLength(0);
  });

  it('kill switch on: an offline learner gets no item either', async () => {
    const { svc, store, inboxStore } = setup();
    await store.upsertDevice(U, 'web', 'tok-1');
    store.killSwitch = true;
    await svc.notify(U, input());
    expect(inboxStore.rows).toHaveLength(0);
  });

  it('kill switch does not stop transactional messages (admin test)', async () => {
    const { svc, store, inboxStore } = setup(new ScriptedSender(), NOON, true);
    store.killSwitch = true;
    await svc.notify(U, { type: 'admin_test', ctx: { streak: 0, daysAway: 0 }, push: { ...push(NOON), type: 'admin_test', category: 'transactional', dedupeKey: undefined } });
    expect(inboxStore.rows).toHaveLength(1);
  });
});

describe('NotificationsService.notifyCatalogue', () => {
  it('offline with a device: sends the catalogue push and stores its item', async () => {
    const { svc, sender, store, inboxStore } = setup();
    const u = userNotHeldOut('streak_milestone');
    await store.upsertDevice(u, 'web', 'tok-1');
    const r = await svc.notifyCatalogue(u, 'streak_milestone', { streak: 7 }, { key: 'streak_milestone:7:2026-12-12' });
    expect(r.push).toBe('sent');
    expect(sender.calls[0].msg.title).toBe('දවස් 7ක streak එකක්! 🔥');
    expect(store.log[0]).toMatchObject({ type: 'streak_milestone', category: 'progress' });
    expect(inboxStore.rows[0]).toMatchObject({ type: 'streak_milestone', surface: 'toast', groupKey: 'maya-streak_milestone' });
  });

  it('an in-app-only type stores its item once per key, online or not', async () => {
    const { svc, sender, inboxStore } = setup();
    await svc.notifyCatalogue(U, 'first_call_done', {}, { key: 'first_call_done' });
    await svc.notifyCatalogue(U, 'first_call_done', {}, { key: 'first_call_done' });
    expect(sender.calls).toHaveLength(0);
    expect(inboxStore.rows).toHaveLength(1);
    expect(inboxStore.rows[0]).toMatchObject({ surface: 'toast', title: 'Your first chat is done! 🎉', category: 'progress' });
  });

  it('can send a toast type to the bell only', async () => {
    const { svc, inboxStore } = setup(new ScriptedSender(), NOON, true);
    await svc.notifyCatalogue(U, 'daily_goal_done', { goalMinutes: 5 }, { key: 'daily_goal_done:2026-12-12', surface: 'bell' });
    expect(inboxStore.rows[0].surface).toBe('bell');
  });

  it('payment failed: an urgent item with no expiry, even with the kill switch on', async () => {
    const { svc, store, inboxStore } = setup(new ScriptedSender(), NOON, true);
    await store.setKillSwitch(true);
    await svc.notifyCatalogue(U, 'payment_failed', {}, { key: 'payment_failed:sub-1' });
    expect(inboxStore.rows[0]).toMatchObject({ surface: 'urgent', expiresAt: null, action: { kind: 'pay' } });
  });
});
