import { describe, expect, it } from 'vitest';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { InboxService } from './inbox.service.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationTriggers } from './notification-triggers.js';
import type { PushSender } from './senders/push-sender.js';

const U = 'learner-1';
const NOW = new Date('2026-12-13T12:00:00+05:30');
const at = (iso: string) => new Date(iso);

function setup(now = NOW) {
  const store = new MemoryNotificationStore();
  const inboxStore = new MemoryInboxStore();
  const events = { isOnline: () => true, notifyUser: () => {} };
  const sender: PushSender = { send: async (tokens) => tokens.map((token) => ({ token, ok: true, dead: false })) };
  const clock = () => now;
  const inbox = new InboxService(inboxStore, events as any, clock);
  const svc = new NotificationsService(store, sender, inbox, events as any, clock);
  const plans = { getPremiumConfig: async () => ({ name: 'Premium', priceLkr: 990, introPriceLkr: 490, introMonths: 1, hintsPerPeriod: 50 }) };
  const triggers = new NotificationTriggers(store, svc, inbox, clock, plans as any);
  const types = () => inboxStore.rows.map((r) => `${r.type}:${r.surface}`);
  return { store, inboxStore, triggers, types };
}

const session = (iso: string, minutes = 3) => ({ startTime: at(iso), durationSeconds: minutes * 60 });

describe('NotificationTriggers.callFinished', () => {
  it('the first call: a first-call toast (and the goal message goes to the bell)', async () => {
    const { store, triggers, types } = setup();
    store.sessions.set(U, [session('2026-12-13T11:50:00+05:30', 6)]);
    await triggers.callFinished(U, 6 * 60);
    expect(types()).toEqual(['first_call_done:toast', 'daily_goal_done:bell']);
  });

  it('a second call the same day adds nothing new', async () => {
    const { store, triggers, inboxStore } = setup();
    store.sessions.set(U, [session('2026-12-13T09:00:00+05:30', 6)]);
    await triggers.callFinished(U, 6 * 60);
    const n = inboxStore.rows.length;
    store.sessions.set(U, [session('2026-12-13T09:00:00+05:30', 6), session('2026-12-13T11:50:00+05:30', 3)]);
    await triggers.callFinished(U, 3 * 60);
    expect(inboxStore.rows.length).toBe(n);
  });

  it('daily goal: only when today reaches the learner goal', async () => {
    const { store, triggers, types } = setup();
    store.goals.set(U, 10);
    store.sessions.set(U, [session('2026-12-12T09:00:00+05:30', 20), session('2026-12-13T11:50:00+05:30', 6)]);
    await triggers.callFinished(U, 6 * 60);
    expect(types()).toEqual([]);
  });

  it('a third day in a row: a streak milestone toast', async () => {
    const { store, triggers, types } = setup();
    store.goals.set(U, 60);
    store.sessions.set(U, [session('2026-12-11T09:00:00+05:30'), session('2026-12-12T09:00:00+05:30'), session('2026-12-13T11:50:00+05:30')]);
    await triggers.callFinished(U, 3 * 60);
    expect(types()).toEqual(['streak_milestone:toast']);
  });

  it('no streak milestone on day 4', async () => {
    const { store, triggers, types } = setup();
    store.goals.set(U, 60);
    store.sessions.set(U, ['10', '11', '12', '13'].map((d) => session(`2026-12-${d}T09:00:00+05:30`)));
    await triggers.callFinished(U, 3 * 60);
    expect(types()).toEqual([]);
  });

  it('XP that crosses a level during this call: a level-up message', async () => {
    const { store, triggers, inboxStore } = setup();
    store.goals.set(U, 60);
    store.sessions.set(U, [session('2026-12-10T09:00:00+05:30'), session('2026-12-13T11:50:00+05:30')]);
    store.xp.xpEventRows = [
      { user_id: U, amount: 95, created_at: '2026-12-10T09:05:00+05:30' },
      { user_id: U, amount: 200, created_at: '2026-12-13T11:55:00+05:30' },
    ];
    await triggers.callFinished(U, 10 * 60);
    expect(inboxStore.rows.map((r) => r.type)).toEqual(['xp_level_up']);
    expect(inboxStore.rows[0].title).toMatch(/^නියමයි! දැන් ඔයා Level \d+ ⭐$/);
  });

  it('never throws: a store failure is swallowed', async () => {
    const { store, triggers } = setup();
    store.practiceSessions = async () => {
      throw new Error('db down');
    };
    await expect(triggers.callFinished(U, 60)).resolves.toBeUndefined();
  });
});

describe('NotificationTriggers.levelCompleted', () => {
  it('Level 1 on Starter: level complete and the Level 2 preview', async () => {
    const { store, triggers, types, inboxStore } = setup();
    store.tiers.set(U, 'starter');
    await triggers.levelCompleted(U, 1, 'office small talk');
    expect(types()).toEqual(['level_complete:toast', 'level2_preview:foryou']);
    expect(inboxStore.rows[0].body).toBe('නියම වැඩක්! දැන් Level 2 open, office small talk ගැන කතා කරමු.');
  });

  it('Level 1 on Premium: no preview', async () => {
    const { store, triggers, types } = setup();
    store.tiers.set(U, 'premium');
    await triggers.levelCompleted(U, 1, 'office small talk');
    expect(types()).toEqual(['level_complete:toast']);
  });

  it('the same level twice: one message', async () => {
    const { store, triggers, inboxStore } = setup();
    store.tiers.set(U, 'premium');
    await triggers.levelCompleted(U, 2, null);
    await triggers.levelCompleted(U, 2, null);
    expect(inboxStore.rows).toHaveLength(1);
  });
});

describe('NotificationTriggers hints', () => {
  it('5 or fewer left after a spend: hints low, once a week', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.hintSpent(U, 5);
    await triggers.hintSpent(U, 4);
    expect(inboxStore.rows.map((r) => [r.type, r.title])).toEqual([['hints_low', 'ඔයාට ඉතුරු hints 5ක් විතරයි']]);
  });

  it('more than 5 or none left: nothing', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.hintSpent(U, 6);
    await triggers.hintSpent(U, 0);
    expect(inboxStore.rows).toEqual([]);
  });

  it('a Starter learner out of hints in a call: the Premium hints nudge with the catalogue number', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.hintRefused(U, true);
    await triggers.hintRefused(U, true);
    expect(inboxStore.rows.map((r) => [r.type, r.body])).toEqual([['out_of_hints', 'Premium එකේ මාසෙකට hints 50ක් තියෙනවා.']]);
  });

  it('a Premium learner out of hints: no upgrade nudge', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.hintRefused(U, false);
    expect(inboxStore.rows).toEqual([]);
  });
});

describe('NotificationTriggers payments', () => {
  it('a failed charge: one urgent payment item per failure, however many retries fail', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.paymentFailed(U, 'sub-1:2026-12-13');
    await triggers.paymentFailed(U, 'sub-1:2026-12-13');
    expect(inboxStore.rows.map((r) => [r.type, r.surface])).toEqual([['payment_failed', 'urgent']]);
  });

  it('a Premium payment resolves the payment item and every waiting upgrade item', async () => {
    const { store, triggers, inboxStore } = setup();
    store.tiers.set(U, 'starter');
    await triggers.levelCompleted(U, 1, null); // level_complete + level2_preview
    await triggers.hintRefused(U, true); // out_of_hints
    await triggers.paymentFailed(U, 'sub-1:2026-12-13');
    await triggers.premiumPaid(U, true);
    const open = inboxStore.rows.filter((r) => !r.resolvedAt).map((r) => r.type);
    expect(open).toEqual(['level_complete']);
  });

  it('moving onto Premium: a welcome item; a renewal: none', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.premiumPaid(U, true);
    expect(inboxStore.rows).toEqual([]);
    await triggers.premiumPaid(U, false);
    expect(inboxStore.rows.map((r) => [r.type, r.surface])).toEqual([['welcome_premium', 'foryou']]);
  });

  it('back on Starter: one card a day', async () => {
    const { triggers, inboxStore } = setup();
    await triggers.backOnStarter(U);
    await triggers.backOnStarter(U);
    expect(inboxStore.rows.map((r) => r.type)).toEqual(['back_on_starter']);
  });
});

describe('NotificationTriggers admin messages', () => {
  it('maintenance: an urgent item for learners active today only, once per window', async () => {
    const { store, triggers, inboxStore } = setup();
    store.sessions.set('today', [session('2026-12-13T08:00:00+05:30')]);
    store.sessions.set('yesterday', [session('2026-12-12T08:00:00+05:30')]);
    const notice = { title: 'අද රෑ මායා පොඩි update එකක් 🛠️', body: 'රෑ 1ත් 2ත් අතර chat කරන්න බැහැ.', startsAt: '2026-12-14T01:00:00+05:30', endsAt: '2026-12-14T02:00:00+05:30' };
    expect(await triggers.maintenanceNotice(notice)).toBe(1);
    expect(await triggers.maintenanceNotice(notice)).toBe(1);
    expect(inboxStore.rows.map((r) => [r.type, r.surface, r.title])).toEqual([['maintenance', 'urgent', notice.title]]);
    expect(inboxStore.rows[0].expiresAt?.toISOString()).toBe(new Date(notice.endsAt).toISOString());
  });

  it('new conversations: a For-you item for learners active in the last 14 days', async () => {
    const { store, triggers, inboxStore } = setup();
    store.sessions.set('recent', [session('2026-12-01T08:00:00+05:30')]);
    store.sessions.set('old', [session('2026-11-20T08:00:00+05:30')]);
    expect(await triggers.announce({ title: 'අලුත් conversations 2ක් ආවා! ✨', body: 'Pharmacy, hotel booking.' })).toBe(1);
    expect(inboxStore.rows.map((r) => [r.type, r.surface, r.cta])).toEqual([['new_conversations', 'foryou', 'Try one now']]);
  });
});

describe('NotificationTriggers.offerViewed', () => {
  it('logs one in-app offer view a day (never a push, never in the inbox)', async () => {
    const { store, triggers, inboxStore } = setup();
    await triggers.offerViewed(U);
    await triggers.offerViewed(U);
    expect(store.log.map((r) => [r.type, r.channel, r.category])).toEqual([['offer_viewed', 'in_app', 'offers']]);
    expect(inboxStore.rows).toEqual([]);
    expect((await store.offerViews([U], new Date(0))).get(U)).toEqual(NOW);
  });
});
