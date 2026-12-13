import { describe, expect, it } from 'vitest';
import { NotificationScheduler } from './notification-scheduler.js';
import { InboxService } from './inbox.service.js';
import { MemoryInboxStore } from './inbox-store.memory.js';
import { NotificationsService } from './notifications.service.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { inHoldout } from './notification-policy.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { MemoryNotificationAdminStore } from './notification-admin-store.memory.js';
import type { DeviceResult, PushMessage, PushSender } from './senders/push-sender.js';

// Colombo is UTC+5:30. 2026-12-12 is a Saturday, 2026-12-13 a Sunday.
const SAT_1745 = new Date('2026-12-12T12:15:00Z');
const SAT_1800 = new Date('2026-12-12T12:30:00Z');
const SAT_1815 = new Date('2026-12-12T12:45:00Z');
const SAT_0700 = new Date('2026-12-12T01:30:00Z');
const SUN_1800 = new Date('2026-12-13T12:30:00Z');
const SAT_1900 = new Date('2026-12-12T13:30:00Z');
const SAT_2000 = new Date('2026-12-12T14:30:00Z');
const SAT_2200 = new Date('2026-12-12T16:30:00Z');
const SUN_0805 = new Date('2026-12-13T02:35:00Z');

class RecordingSender implements PushSender {
  calls: { tokens: string[]; msg: PushMessage }[] = [];
  async send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> {
    this.calls.push({ tokens, msg });
    return tokens.map((token) => ({ token, ok: true, dead: false }));
  }
}

const TYPES = ['daily_reminder', 'streak_risk', 'winback_3d', 'weekly_summary'];
function learners(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n; i++) {
    const id = `learner-${i}`;
    if (TYPES.every((t) => !inHoldout(id, t))) out.push(id);
  }
  return out;
}
const [A, B] = learners(2);

/** 5-minute session at 18:00 Colombo on the given date (so the usual hour matches the 18:00 default). */
const session = (date: string) => ({ startTime: new Date(`${date}T12:30:00Z`), durationSeconds: 300 });
/** 5-minute session at hh:mm Colombo. */
const sessionAt = (date: string, hhmm: string, seconds = 300) => ({ startTime: new Date(`${date}T${hhmm}:00+05:30`), durationSeconds: seconds });

function setup(opts: { schedulerFlag?: string; online?: boolean; email?: unknown; texts?: NotificationTextsService } = {}) {
  const store = new MemoryNotificationStore();
  const sender = new RecordingSender();
  let now = SAT_1800;
  const events = { isOnline: () => !!opts.online, notifyUser: () => {} };
  const inboxStore = new MemoryInboxStore();
  const inbox = new InboxService(inboxStore, events as any, () => now);
  const svc = new NotificationsService(store, sender, inbox, events as any, () => now, opts.texts);
  const config = { get: (k: string) => (k === 'NOTIFICATIONS_SCHEDULER' ? opts.schedulerFlag : undefined) };
  const scheduler = new NotificationScheduler(store, svc, config as any, inbox, undefined, opts.email as any);
  const learner = async (id: string, dates: string[], reminderHour: number | null = null) => {
    await store.upsertDevice(id, 'web', `tok-${id}`);
    store.sessions.set(id, dates.map(session));
    if (reminderHour !== null) {
      await store.savePrefs(id, { reminders: true, progress: true, offers: false, reminderHour, offersConsentAt: null, offersConsentSource: null });
    }
  };
  const run = (at: Date, o?: { dryRun?: boolean }) => {
    now = at;
    return scheduler.runDue(at, o);
  };
  return { store, sender, scheduler, learner, run, inboxStore };
}

describe('NotificationScheduler daily nudge', () => {
  it("sends the daily reminder at the learner's hour and not an hour before", async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-11'], 18);
    expect((await run(SAT_1745)).sent).toBe(0);
    const r = await run(SAT_1800);
    expect(r.sent).toBe(1);
    expect(sender.calls[0].msg.title).toBe('අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀');
  });

  it('with no pick, a learner who practises at 18:00 is reminded at 18:00', async () => {
    const { learner, run } = setup();
    await learner(A, ['2026-12-11']);
    expect((await run(SAT_0700)).sent).toBe(0);
    expect((await run(SAT_1800)).sent).toBe(1);
  });

  it('a later run in the same hour still sends if the first was missed (server down at 18:00)', async () => {
    const { learner, run } = setup();
    await learner(A, ['2026-12-11']);
    expect((await run(SAT_1815)).sent).toBe(1);
  });

  it('a second run in the same hour sends nothing more', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await run(SAT_1800);
    const second = await run(SAT_1815);
    expect(second.sent).toBe(0);
    expect(second.duplicate).toBe(1);
    expect(sender.calls).toHaveLength(1);
  });

  it('picks the streak wording for a 2-day streak', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-10', '2026-12-11']);
    await run(SAT_2000);
    expect(sender.calls[0].msg.title).toBe('ඔයාගේ දවස් 2ක streak එක නැති කරගන්න එපා! 🔥');
  });

  it('skips learners who practised today', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-11', '2026-12-12']);
    const r = await run(SAT_1800);
    expect(r.due).toBe(0);
    expect(sender.calls).toHaveLength(0);
  });

  it('skips learners with reminders off', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await store.savePrefs(A, { reminders: false, progress: true, offers: false, reminderHour: null, offersConsentAt: null, offersConsentSource: null });
    await run(SAT_1800);
    expect(sender.calls).toHaveLength(0);
  });
});

describe('NotificationScheduler weekly summary', () => {
  it('sends the weekly summary on Sunday at 18:00 only', async () => {
    const { sender, learner, run } = setup();
    // Practised today, so no daily nudge gets in the way.
    await learner(A, ['2026-12-08', '2026-12-10', '2026-12-13']);
    expect((await run(SAT_1800)).sent).toBe(0);
    const r = await run(SUN_1800);
    expect(r.sent).toBe(1);
    expect(sender.calls[0].msg).toMatchObject({
      title: 'මේ සතියේ ඔයා නියමෙට practice කළා! 🎉',
      body: 'දවස් 3ක්, විනාඩි 15ක්! ලබන සතියෙත් මේ විදියටම යමු! 💪',
      tag: 'maya-weekly_summary',
    });
  });

  it('counts only the last 7 Colombo days (Monday to Sunday)', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-06', '2026-12-13']); // last Sunday + today
    await run(SUN_1800);
    expect(sender.calls[0].msg.body.startsWith('දවස් 1ක්, විනාඩි 5ක්!')).toBe(true);
  });
});

describe('NotificationScheduler safety', () => {
  it("one learner's error does not stop the others", async () => {
    const { store, sender, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await learner(B, ['2026-12-11']);
    const listTokens = store.listTokens.bind(store);
    store.listTokens = async (u: string) => {
      if (u === A) throw new Error('db down');
      return listTokens(u);
    };
    const r = await run(SAT_1800);
    expect(r.failed).toBe(1);
    expect(r.sent).toBe(1);
    expect(sender.calls[0].tokens).toEqual([`tok-${B}`]);
  });

  it('dry run plans but sends and logs nothing', async () => {
    const { store, sender, learner, run } = setup();
    await learner(A, ['2026-12-10', '2026-12-11']);
    const r = await run(SAT_2000, { dryRun: true });
    expect(r.planned).toEqual([{ userId: A, type: 'streak_risk' }]);
    expect(r.due).toBe(1);
    expect(sender.calls).toHaveLength(0);
    expect(store.log).toHaveLength(0);
  });

  it('the cron does nothing unless NOTIFICATIONS_SCHEDULER=on', async () => {
    const off = setup();
    let called = 0;
    off.scheduler.runDue = async () => (called++, { due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, inApp: 0, purged: 0, planned: [], turnedOff: [] });
    await off.scheduler.tick();
    expect(called).toBe(0);
    const on = setup({ schedulerFlag: 'on' });
    on.scheduler.runDue = async () => (called++, { due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, inApp: 0, purged: 0, planned: [], turnedOff: [] });
    await on.scheduler.tick();
    expect(called).toBe(1);
  });
});

describe('NotificationScheduler review follow-ups', () => {
  it('a reminder hour saved inside quiet hours falls back to 18:00', async () => {
    const { learner, run } = setup();
    await learner(A, ['2026-12-11'], 22);
    expect((await run(SAT_1800)).sent).toBe(1);
  });

  it('frees a send left as "sending" by a crash, so this run retries it', async () => {
    const { store, sender, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    // A crash at 18:00 left the claimed row behind without sending.
    await store.insertLog({
      userId: A, type: 'daily_reminder', category: 'reminders', status: 'sending', deviceCount: 0, holdout: false,
      sentAt: SAT_1800, dedupeKey: 'daily_reminder:2026-12-12',
    });
    const r = await run(SAT_1815);
    expect(r.sent).toBe(1);
    expect(sender.calls).toHaveLength(1);
    expect(store.log[0].status).toBe('failed');
  });

  it('leaves a recent "sending" row alone (another server may be sending it now)', async () => {
    const { store, sender, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await store.insertLog({
      userId: A, type: 'daily_reminder', category: 'reminders', status: 'sending', deviceCount: 0, holdout: false,
      sentAt: new Date(SAT_1815.getTime() - 60_000), dedupeKey: 'daily_reminder:2026-12-12',
    });
    const r = await run(SAT_1815);
    expect(r.duplicate).toBe(1);
    expect(sender.calls).toHaveLength(0);
  });

  it('a dry run does not touch stale rows', async () => {
    const { store, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await store.insertLog({
      userId: A, type: 'daily_reminder', category: 'reminders', status: 'sending', deviceCount: 0, holdout: false,
      sentAt: SAT_1800, dedupeKey: 'daily_reminder:2026-12-12',
    });
    await run(SAT_1815, { dryRun: true });
    expect(store.log[0].status).toBe('sending');
  });
});

describe('NotificationScheduler Phase 2 alignment', () => {
  it('streak learner gets streak_risk at 20:00, not at their reminder hour', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-10', '2026-12-11'], 12);
    expect((await run(new Date('2026-12-12T06:30:00Z'))).due).toBe(0); // 12:00, their picked hour
    expect((await run(SAT_1800)).due).toBe(0);
    const r = await run(SAT_2000);
    expect(r.sent).toBe(1);
    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0].msg.title).toBe('ඔයාගේ දවස් 2ක streak එක නැති කරගන්න එපා! 🔥');
  });

  it('learner with no pick gets the reminder at their usual hour', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, []);
    store.sessions.set(A, [sessionAt('2026-12-09', '19:10'), sessionAt('2026-12-11', '19:40')]);
    expect((await run(SAT_1800)).due).toBe(0);
    expect((await run(SAT_1900)).sent).toBe(1);
    expect(sender.calls).toHaveLength(1);
  });

  it('picked hour wins over the usual hour', async () => {
    const { learner, store, run } = setup();
    await learner(A, [], 12);
    store.sessions.set(A, [sessionAt('2026-12-09', '19:10'), sessionAt('2026-12-11', '19:40')]);
    expect((await run(SAT_1900)).due).toBe(0);
    expect((await run(new Date('2026-12-12T06:30:00Z'))).sent).toBe(1);
  });

  it('a learner who practises late at night is reminded at 20:00, never at night', async () => {
    const { learner, store, run } = setup();
    await learner(A, []);
    store.sessions.set(A, [sessionAt('2026-12-09', '22:30'), sessionAt('2026-12-11', '23:10')]);
    expect((await run(SAT_1800)).due).toBe(0);
    expect((await run(SAT_2000)).sent).toBe(1);
  });

  it('sends in Sinhala by default, and by country English to non-Sri Lankan numbers', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await learner(B, ['2026-12-11']);
    store.phones.set(A, '+94771234567');
    store.phones.set(B, '+447700900123');
    store.languageMode = 'country';
    await run(SAT_1800);
    const byToken = new Map(sender.calls.map((c) => [c.tokens[0], c.msg.title]));
    expect(byToken.get(`tok-${A}`)).toBe('අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀');
    expect(byToken.get(`tok-${B}`)).toBe("Haven't chatted with Maya yet today? 👀");
  });

  it("numbers come from the learner's sessions", async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
    store.phones.set(A, '+447700900123');
    store.languageMode = 'country';
    await run(SAT_2000);
    expect(sender.calls[0].msg.title).toBe("Don't lose your 4-day streak! 🔥");
    expect(sender.calls[0].msg.body.startsWith('4 days of practice in a row!')).toBe(true);

    const week = setup();
    await week.learner(B, []);
    week.store.phones.set(B, '+447700900123');
    week.store.languageMode = 'country';
    // 7 min 30 s + 4 min 10 s + 1 min 5 s = 12 min 45 s → 12 minutes, on 2 days.
    week.store.sessions.set(B, [
      sessionAt('2026-12-08', '18:00', 450),
      sessionAt('2026-12-13', '09:00', 250),
      sessionAt('2026-12-13', '10:00', 65),
    ]);
    await week.run(SUN_1800);
    expect(week.sender.calls[0].msg.body.startsWith('2 days, 12 minutes!')).toBe(true);
  });

  it('win-back gives the real days away', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-09']);
    store.phones.set(A, '+447700900123');
    store.languageMode = 'country';
    await run(SAT_1800);
    expect(sender.calls[0].msg.body).toContain("It's been 3 days since");
  });

  it('a run at 08:05 sends held messages', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    // Held overnight by an earlier send in quiet hours.
    await store.insertLog({
      userId: A, type: 'weekly_summary', category: 'progress', status: 'deferred', deviceCount: 0, holdout: false,
      sentAt: SAT_2200, dedupeKey: 'weekly_summary:2026-12-12', sendAfter: new Date('2026-12-13T02:30:00Z'),
      expiresAt: new Date('2026-12-19T16:30:00Z'),
      payload: { cooldownHours: 144, message: { title: 'Week', body: 'Nice', link: '/history' } },
    });
    const r = await run(SUN_0805);
    expect(r.sent).toBe(1);
    expect(sender.calls.map((c) => c.msg.title)).toEqual(['Week']);
  });

  it('a dry run at 08:05 leaves held messages alone', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    await store.insertLog({
      userId: A, type: 'weekly_summary', category: 'progress', status: 'deferred', deviceCount: 0, holdout: false,
      sentAt: SAT_2200, sendAfter: new Date('2026-12-13T02:30:00Z'), expiresAt: new Date('2026-12-19T16:30:00Z'),
      payload: { cooldownHours: 144, message: { title: 'Week', body: 'Nice', link: '/history' } },
    });
    await run(SUN_0805, { dryRun: true });
    expect(sender.calls).toHaveLength(0);
    expect(store.log[0].status).toBe('deferred');
  });

  it('nothing is due at 22:00', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-11'], 20);
    await learner(B, ['2026-12-10', '2026-12-11']);
    const r = await run(SAT_2200);
    expect(r.due).toBe(0);
    expect(sender.calls).toHaveLength(0);
  });
});

describe('NotificationScheduler in-app (Phase 3 Part A)', () => {
  it('daily nudge goes through notify and lands in the bell', async () => {
    const { learner, run, inboxStore } = setup();
    await learner(A, ['2026-12-11'], 18);
    await run(SAT_1800);
    expect(inboxStore.rows).toHaveLength(1);
    expect(inboxStore.rows[0]).toMatchObject({ userId: A, type: 'daily_reminder', surface: 'bell' });
  });

  it('an online learner gets the item but no push', async () => {
    const { sender, learner, run, inboxStore } = setup({ online: true });
    await learner(A, ['2026-12-11'], 18);
    const r = await run(SAT_1800);
    expect(sender.calls).toHaveLength(0);
    expect(r.inApp).toBe(1);
    expect(r.sent).toBe(0);
    expect(inboxStore.rows).toHaveLength(1);
  });

  it("weekly report creates a For-you item with the week's numbers", async () => {
    const { sender, learner, run, inboxStore } = setup();
    await learner(A, ['2026-12-08', '2026-12-10', '2026-12-13']);
    await run(SUN_1800);
    const item = inboxStore.rows.find((r) => r.type === 'weekly_report');
    expect(item?.surface).toBe('foryou');
    expect(item?.payload).toMatchObject({
      days: 3,
      minutes: 15,
      practisedDays: ['2026-12-08', '2026-12-10', '2026-12-13'],
      from: '2026-12-07',
      to: '2026-12-13',
    });
    expect(sender.calls.some((c) => c.msg.title.includes('🎉'))).toBe(true);
  });

  it('weekly XP uses the shared XP rules', async () => {
    const { store, learner, run, inboxStore } = setup();
    await learner(A, ['2026-12-10']);
    store.xp.sessionRows.push({ user_id: A, duration_seconds: 600, roadmap_level_id: null, created_at: '2026-12-10T12:30:00Z' });
    store.xp.xpEventRows.push({ user_id: A, amount: 20, created_at: '2026-12-11T10:00:00Z' });
    store.xp.xpEventRows.push({ user_id: A, amount: 50, created_at: '2026-12-05T10:00:00Z' }); // 8 days before
    store.xp.progressRows.push({ user_id: A, roadmap_level_id: 'lvl-1', status: 'completed', xp_earned: 100, completed_at: '2026-12-09T10:00:00Z' });
    await run(SUN_1800);
    const item = inboxStore.rows.find((r) => r.type === 'weekly_report');
    expect(item?.payload).toMatchObject({ xp: 10 * 5 + 20 + 100 });
  });

  it('a learner with no push device but recent practice still gets the weekly item', async () => {
    const { store, run, inboxStore, sender } = setup();
    store.sessions.set(B, [session('2026-12-10')]);
    await run(SUN_1800);
    expect(inboxStore.rows.find((r) => r.userId === B && r.type === 'weekly_report')).toBeDefined();
    expect(sender.calls).toHaveLength(0);
  });

  it('the run purges items older than 30 days', async () => {
    const { run, inboxStore } = setup();
    await inboxStore.insert({
      userId: A, type: 'daily_reminder', category: 'reminders', surface: 'bell', priority: 0, title: 't', body: 'b',
      cta: null, action: null, groupKey: 'g', logId: null, payload: null,
      createdAt: new Date(SAT_1800.getTime() - 31 * 86_400_000), expiresAt: null,
    });
    const r = await run(SAT_1800);
    expect(r.purged).toBe(1);
    expect(inboxStore.rows).toHaveLength(0);
  });
});

describe('NotificationScheduler Part B rows', () => {
  const free = (t: string) => {
    for (let i = 0; ; i++) if (!inHoldout(`pb-${i}`, t) && !inHoldout(`pb-${i}`, 'daily_reminder')) return `pb-${i}`;
  };
  const A = free('day2_nudge');
  const B = free('premium_ending');
  it('day 2 replaces the daily reminder for a learner who started yesterday', async () => {
    const { store, sender, learner, run, inboxStore } = setup();
    await learner(A, ['2026-12-11'], 18);
    store.profiles.set(A, { signupAt: new Date('2026-12-11T09:00:00+05:30'), tier: 'starter', planStatus: 'active', periodEnd: null });
    const r = await run(SAT_1800);
    expect(r.sent).toBe(1);
    expect(sender.calls[0].msg.title).toBe('අද ඔයාගේ දෙවෙනි දවස! ✨');
    expect(inboxStore.rows.map((x) => x.type)).toEqual(['day2_nudge']);
  });

  it('Premium ending goes out at 10:00 even with reminders off', async () => {
    const { store, sender, run } = setup();
    await store.upsertDevice(B, 'web', 'tok-b');
    await store.savePrefs(B, { reminders: false, progress: false, offers: false, reminderHour: null, offersConsentAt: null, offersConsentSource: null });
    store.sessions.set(B, [session('2026-12-10')]);
    store.profiles.set(B, { signupAt: new Date('2026-10-01T00:00:00Z'), tier: 'premium', planStatus: 'canceled', periodEnd: new Date('2026-12-14T09:00:00+05:30') });
    const r = await run(new Date('2026-12-12T10:00:00+05:30'));
    expect(r.sent).toBe(1);
    expect(sender.calls[0].msg.title).toBe('ඔයාගේ Premium දවස් 2කින් ඉවරයි');
  });

  it('intro ending also queues the email with the date and the full price', async () => {
    const store = new MemoryNotificationStore();
    const inbox = new InboxService(new MemoryInboxStore(), { isOnline: () => false, notifyUser: () => {} } as any, () => now);
    const now = new Date('2026-12-13T10:00:00+05:30');
    const svc = new NotificationsService(store, new RecordingSender(), inbox, { isOnline: () => false, notifyUser: () => {} } as any, () => now);
    const plans = { getPremiumConfig: async () => ({ name: 'Premium', priceLkr: 1990, introPriceLkr: 990, introMonths: 2, hintsPerPeriod: 50 }) };
    const queued: unknown[][] = [];
    const email = { enqueue: async (...a: unknown[]) => void queued.push(a) };
    const scheduler = new NotificationScheduler(store, svc, { get: () => undefined } as any, inbox, plans as any, email as any);
    const C = free('intro_ending');
    await store.upsertDevice(C, 'web', 'tok-c');
    store.sessions.set(C, [session('2026-12-12')]);
    store.profiles.set(C, { signupAt: new Date('2026-10-01T00:00:00Z'), tier: 'premium', planStatus: 'active', periodEnd: null });
    store.subscriptions.set(C, { status: 'ACTIVE', introCyclesRemaining: 0, installmentsPaid: 2, nextBillingDate: '2026-12-18' });
    await scheduler.runDue(now);
    expect(queued).toEqual([[C, 'intro_ending', { chargeOn: '2026-12-18', fullPrice: 1990 }, `intro_ending/${C}:2026-12-18`]]);
  });

  it('dry run lists the Part B rows without sending', async () => {
    const { store, sender, learner, run } = setup();
    await learner(A, ['2026-12-11'], 18);
    store.profiles.set(A, { signupAt: new Date('2026-12-11T09:00:00+05:30'), tier: 'starter', planStatus: 'active', periodEnd: null });
    const r = await run(SAT_1800, { dryRun: true });
    expect(r.planned).toEqual([{ userId: A, type: 'day2_nudge' }]);
    expect(sender.calls).toHaveLength(0);
  });
});

describe('NotificationScheduler and messages an admin turned off', () => {
  const off = async (key: string) => {
    const texts = new NotificationTextsService(new MemoryNotificationAdminStore());
    await texts.save(key, { enabled: false, si: null, en: null }, 'admin');
    return texts;
  };

  it('a dry run leaves a turned-off reminder out of the plan and counts it as turned off', async () => {
    const { learner, run } = setup({ texts: await off('streak_risk') });
    await learner(A, ['2026-12-10', '2026-12-11']);
    const r = await run(SAT_2000, { dryRun: true });
    expect(r.planned).toEqual([]);
    expect(r.turnedOff).toEqual([{ userId: A, type: 'streak_risk' }]);
    expect(r.skipped).toBe(1);
  });

  it('a dry run leaves a turned-off catalogue message out too', async () => {
    const { store, learner, run } = setup({ texts: await off('day2_nudge') });
    await learner(A, ['2026-12-11'], 18);
    store.profiles.set(A, { signupAt: new Date('2026-12-11T09:00:00+05:30'), tier: 'starter', planStatus: 'active', periodEnd: null });
    const r = await run(SAT_1800, { dryRun: true });
    expect(r.planned).toEqual([]);
    expect(r.turnedOff).toEqual([{ userId: A, type: 'day2_nudge' }]);
  });

  it('the real run reports the same message as turned off and sends nothing', async () => {
    const { sender, learner, run } = setup({ texts: await off('streak_risk') });
    await learner(A, ['2026-12-10', '2026-12-11']);
    const r = await run(SAT_2000);
    expect(sender.calls).toHaveLength(0);
    expect(r.turnedOff).toEqual([{ userId: A, type: 'streak_risk' }]);
    expect(r.skipped).toBe(1);
  });
});

describe('NotificationScheduler email triggers', () => {
  function withEmail() {
    const queued: [string, string, Record<string, unknown>, string][] = [];
    const email = { enqueue: async (u: string, k: string, p: Record<string, unknown>, key: string) => void queued.push([u, k, p, key]) };
    return { ...setup({ email }), queued };
  }

  it("queues the weekly report email with the week's numbers on Sunday at 18:00", async () => {
    const { learner, run, queued } = withEmail();
    await learner(A, ['2026-12-11', '2026-12-12'], 18);
    await run(SUN_1800);
    expect(queued.filter((q) => q[1] === 'weekly_report')).toEqual([[A, 'weekly_report', { days: 2, minutes: 10, xp: 0 }, `weekly_report/${A}:2026-12-13`]]);
  });

  it('sends no weekly report email for a week without practice, or with progress turned off', async () => {
    const { store, learner, run, queued } = withEmail();
    await learner(A, ['2026-12-05'], 18);
    await learner(B, ['2026-12-12']);
    await store.savePrefs(B, { reminders: true, progress: false, offers: false, reminderHour: null, offersConsentAt: null, offersConsentSource: null });
    await run(SUN_1800);
    expect(queued.filter((q) => q[1] === 'weekly_report')).toEqual([]);
  });

  it('queues the a-week-away email with the streak that ended on the last practice day', async () => {
    const { learner, run, queued } = withEmail();
    await learner(A, ['2026-12-03', '2026-12-04', '2026-12-05'], 18);
    await run(SAT_1800);
    expect(queued).toEqual([[A, 'week_away', { streak: 3 }, `week_away/${A}:2026-12-05`]]);
  });

  it('queues the something-new email after 14 days away, at the reminder hour, email only', async () => {
    const { learner, run, queued, sender, inboxStore } = withEmail();
    await learner(A, ['2026-11-28'], 18);
    await run(SAT_1745);
    expect(queued).toEqual([]);
    await run(SAT_1800);
    expect(queued).toEqual([[A, 'something_new', {}, `something_new/${A}:2026-12-12`]]);
    expect(sender.calls).toHaveLength(0);
    expect(inboxStore.rows).toHaveLength(0);
  });

  it('no win-back emails with reminders off, and none in a dry run', async () => {
    const { store, learner, run, queued } = withEmail();
    await learner(A, ['2026-11-28'], 18);
    await learner(B, ['2026-12-05'], 18);
    await run(SAT_1800, { dryRun: true });
    expect(queued).toEqual([]);
    await store.savePrefs(A, { reminders: false, progress: true, offers: false, reminderHour: 18, offersConsentAt: null, offersConsentSource: null });
    await store.savePrefs(B, { reminders: false, progress: true, offers: false, reminderHour: 18, offersConsentAt: null, offersConsentSource: null });
    await run(SAT_1800);
    expect(queued).toEqual([]);
  });
});
