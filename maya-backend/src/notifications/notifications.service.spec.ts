import { describe, expect, it } from 'vitest';
import { NotificationsService } from './notifications.service.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import type { DeviceResult, PushMessage, PushSender } from './senders/push-sender.js';
import { inHoldout } from './notification-policy.js';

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

function setup(sender = new ScriptedSender(), now = NOON) {
  const store = new MemoryNotificationStore();
  const svc = new NotificationsService(store, sender, () => now);
  return { store, sender, svc };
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
    const later = new NotificationsService(store, new ScriptedSender(), () => new Date('2026-12-14T06:30:00Z'));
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
  const n = { type: 'daily_reminder', category: 'reminders' as const, cooldownHours: 20, message: MSG };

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
    const r = await svc.sendToUser(U, n);
    expect(r.status).toBe('skipped:quiet_hours');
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
    expect(first.status).toBe('skipped:quiet_hours');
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
    const svc = new NotificationsService(store, sender, () => now);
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
    const r = await svc.sendToUser(U, { type: 'renewal_soon', category: 'transactional', cooldownHours: 0, message: MSG });
    const logId = r.logId!;
    await svc.markEvent('someone-else', logId, 'opened');
    expect(store.log[0].openedAt).toBeNull();
    await svc.markEvent(U, logId, 'opened');
    expect(store.log[0].openedAt?.toISOString()).toBe(NOON.toISOString());
  });
});
