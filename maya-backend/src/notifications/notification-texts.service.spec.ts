import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { NotificationsService } from './notifications.service.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { MemoryNotificationAdminStore } from './notification-admin-store.memory.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { InboxService } from './inbox.service.js';
import { expiryFor, nudgeMessage } from './messages.js';
import { inHoldout } from './notification-policy.js';
import type { DeviceResult, PushMessage, PushSender } from './senders/push-sender.js';

const NOON = new Date('2026-12-12T06:30:00Z');

class Sender implements PushSender {
  calls: PushMessage[] = [];
  async send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    this.calls.push(msg);
    return tokens.map((token) => ({ token, ok: true, dead: false }));
  }
}

function learner(type: string): string {
  for (let i = 0; i < 1000; i++) if (!inHoldout(`learner-${i}`, type)) return `learner-${i}`;
  throw new Error('none');
}

function setup(online = false) {
  const admin = new MemoryNotificationAdminStore();
  const texts = new NotificationTextsService(admin);
  const store = new MemoryNotificationStore();
  const sender = new Sender();
  const events = { isOnline: () => online, notifyUser: () => {} };
  const inboxStore = new MemoryInboxStore();
  const svc = new NotificationsService(store, sender, new InboxService(inboxStore, events as any, () => NOON), events as any, () => NOON, texts);
  return { admin, texts, store, sender, inboxStore, svc };
}

describe('NotificationTextsService', () => {
  it('lists every message with its code text and the saved version', async () => {
    const { texts } = setup();
    await texts.save('week_away', { enabled: true, si: { title: 'T', body: 'B' }, en: null }, 'admin');
    const list = await texts.list();
    expect(list).toHaveLength(25);
    expect(list.find((t) => t.key === 'week_away')?.override).toMatchObject({ enabled: true, si: { title: 'T', body: 'B' } });
    expect(list.find((t) => t.key === 'day2_nudge')?.override).toBeNull();
  });

  it('refuses placeholders the message cannot fill, empty text and too-long text', async () => {
    const { texts } = setup();
    await expect(texts.save('streak_risk', { enabled: true, si: { title: '{price}', body: 'x' }, en: null }, 'a')).rejects.toThrow(/\{price\}/);
    await expect(texts.save('streak_risk', { enabled: true, si: { title: ' ', body: 'x' }, en: null }, 'a')).rejects.toBeInstanceOf(BadRequestException);
    await expect(texts.save('streak_risk', { enabled: true, si: { title: 'x'.repeat(81), body: 'x' }, en: null }, 'a')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses English that would say "1 days", and says what to write instead', async () => {
    const { texts } = setup();
    await expect(texts.save('winback_3d', { enabled: true, si: null, en: { title: 'Hi', body: '{daysAway} days away' } }, 'a')).rejects.toThrow(
      'Write {daysAwayText} instead of "{daysAway} days", so one reads "1 day" and more read "3 days".',
    );
    // Sinhala uses the same word for any number, so it's not checked.
    await expect(texts.save('winback_3d', { enabled: true, si: { title: 'Hi', body: 'දවස් {daysAway}ක් days' }, en: null }, 'a')).resolves.not.toBeNull();
  });

  it('takes English for any message, and refuses unknown keys', async () => {
    const { texts } = setup();
    await expect(texts.save('first_call_done', { enabled: true, si: null, en: { title: 'Done!', body: 'Nice' } }, 'a')).resolves.toMatchObject({ en: { title: 'Done!' } });
    await expect(texts.save('nope', { enabled: true, si: null, en: null }, 'a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to turn off a billing message', async () => {
    const { texts } = setup();
    await expect(texts.save('payment_failed', { enabled: false, si: null, en: null }, 'a')).rejects.toThrow(/can't be turned off/);
  });

  it('saving the code text back (on, nothing edited) removes the row', async () => {
    const { texts, admin } = setup();
    await texts.save('week_away', { enabled: false, si: null, en: null }, 'a');
    expect(admin.texts.has('week_away')).toBe(true);
    await texts.save('week_away', { enabled: true, si: null, en: null }, 'a');
    expect(admin.texts.has('week_away')).toBe(false);
  });

  it('reset removes the row and the next send uses the code text', async () => {
    const { texts } = setup();
    await texts.save('week_away', { enabled: true, si: { title: 'T', body: 'B' }, en: null }, 'a');
    expect((await texts.get('week_away'))?.si?.title).toBe('T');
    await texts.reset('week_away');
    expect(await texts.get('week_away')).toBeNull();
  });
});

describe('NotificationsService with edited texts', () => {
  it('a catalogue message uses the edited Sinhala text, numbers filled, in the push and the in-app item', async () => {
    const u = learner('streak_milestone');
    const { texts, svc, store, sender, inboxStore } = setup();
    await store.upsertDevice(u, 'web', 'tok-1');
    await texts.save('streak_milestone', { enabled: true, si: { title: '{streak} දවසක්!', body: 'දිගටම යමු' }, en: null }, 'a');
    await svc.notifyCatalogue(u, 'streak_milestone', { streak: 7 }, { key: 'k1' });
    expect(sender.calls[0]).toMatchObject({ title: '7 දවසක්!', body: 'දිගටම යමු' });
    expect(inboxStore.rows[0]).toMatchObject({ title: '7 දවසක්!', body: 'දිගටම යමු' });
  });

  it('a turned-off message sends nothing and adds no item', async () => {
    const u = learner('week_away');
    const { texts, svc, store, sender, inboxStore } = setup();
    await store.upsertDevice(u, 'web', 'tok-1');
    await texts.save('week_away', { enabled: false, si: null, en: null }, 'a');
    const r = await svc.notifyCatalogue(u, 'week_away', {}, { key: 'k2' });
    expect(r).toEqual({ inboxId: null, push: 'skipped:turned_off' });
    expect(sender.calls).toHaveLength(0);
    expect(inboxStore.rows).toHaveLength(0);
  });

  it('a reminder goes out in the learner language, push and in-app item alike', async () => {
    const u = learner('streak_risk');
    const { texts, svc, store, sender, inboxStore } = setup();
    await store.upsertDevice(u, 'web', 'tok-1');
    await texts.save('streak_risk', { enabled: true, si: { title: 'si {streak}', body: 'si' }, en: { title: 'en {streak}', body: 'en' } }, 'a');
    const ctx = { streak: 5, daysAway: 0 };
    await svc.notify(u, {
      type: 'streak_risk',
      ctx,
      lang: 'en',
      push: { type: 'streak_risk', category: 'reminders', cooldownHours: 0, message: nudgeMessage('streak_risk', ctx, 'en'), dedupeKey: 'k3', expiresAt: expiryFor('streak_risk', NOON) },
    });
    expect(sender.calls[0].title).toBe('en 5');
    expect(inboxStore.rows[0].title).toBe('en 5');
  });

  it('without edits the code text is sent unchanged', async () => {
    const u = learner('week_away');
    const { svc, store, sender } = setup();
    await store.upsertDevice(u, 'web', 'tok-1');
    await svc.notifyCatalogue(u, 'week_away', {}, { key: 'k4' });
    expect(sender.calls[0].title).toBe('සතියක් ගෙවිලා ගියා නේද? 🌱');
  });
});

describe('NotificationsService message language', () => {
  const SL = '+94771234567';
  const UK = '+447700900123';

  it('is Sinhala for everyone until the admin changes it', async () => {
    const u = learner('week_away');
    const { svc, store, sender, inboxStore } = setup();
    store.phones.set(u, UK);
    await store.upsertDevice(u, 'web', 'tok-1');
    expect(await svc.languageMode()).toBe('si');
    await svc.notifyCatalogue(u, 'week_away', {}, { key: 'k1' });
    expect(sender.calls[0].title).toBe('සතියක් ගෙවිලා ගියා නේද? 🌱');
    expect(inboxStore.rows[0].title).toBe('සතියක් ගෙවිලා ගියා නේද? 🌱');
  });

  it('English for everyone: push and in-app item in English, Sri Lankans too', async () => {
    const u = learner('week_away');
    const { svc, store, sender, inboxStore } = setup();
    store.phones.set(u, SL);
    await store.upsertDevice(u, 'web', 'tok-1');
    await svc.setLanguageMode('en', 'admin');
    await svc.notifyCatalogue(u, 'week_away', {}, { key: 'k1' });
    expect(sender.calls[0].title).toBe("It's been a week, hasn't it? 🌱");
    expect(inboxStore.rows[0].title).toBe("It's been a week, hasn't it? 🌱");
  });

  it('by country: Sri Lankan numbers get Sinhala, others and learners without a number get English', async () => {
    const { svc, store } = setup();
    store.phones.set('sl', SL);
    store.phones.set('uk', UK);
    await svc.setLanguageMode('country', 'admin');
    const langs = await svc.languagesFor(['sl', 'uk', 'none']);
    expect(Object.fromEntries(langs)).toEqual({ sl: 'si', uk: 'en', none: 'en' });
  });

  it('an edited English text is used for English learners', async () => {
    const u = learner('week_away');
    const { svc, store, texts, sender, inboxStore } = setup();
    store.phones.set(u, UK);
    await store.upsertDevice(u, 'web', 'tok-1');
    await svc.setLanguageMode('country', 'admin');
    await texts.save('week_away', { enabled: true, si: null, en: { title: 'Miss you!', body: 'Come back' } }, 'a');
    await svc.notifyCatalogue(u, 'week_away', {}, { key: 'k1' });
    expect(sender.calls[0]).toMatchObject({ title: 'Miss you!', body: 'Come back' });
    expect(inboxStore.rows[0]).toMatchObject({ title: 'Miss you!', body: 'Come back' });
  });

  it('refuses a mode it does not know', async () => {
    const { svc } = setup();
    await expect(svc.setLanguageMode('fr' as any, 'admin')).rejects.toThrow();
  });
});
