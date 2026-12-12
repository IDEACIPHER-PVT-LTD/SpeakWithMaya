import { describe, expect, it } from 'vitest';
import { NotificationScheduler } from './notification-scheduler.js';
import { NotificationsService } from './notifications.service.js';
import { MemoryNotificationStore } from './notification-store.memory.js';
import { inHoldout } from './notification-policy.js';
import type { DeviceResult, PushMessage, PushSender } from './senders/push-sender.js';

// Colombo is UTC+5:30. 2026-12-12 is a Saturday, 2026-12-13 a Sunday.
const SAT_1745 = new Date('2026-12-12T12:15:00Z');
const SAT_1800 = new Date('2026-12-12T12:30:00Z');
const SAT_1815 = new Date('2026-12-12T12:45:00Z');
const SAT_0700 = new Date('2026-12-12T01:30:00Z');
const SUN_1800 = new Date('2026-12-13T12:30:00Z');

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

/** 5-minute session at 10:00 Colombo on the given date. */
const session = (date: string) => ({ startTime: new Date(`${date}T04:30:00Z`), durationSeconds: 300 });

function setup(opts: { schedulerFlag?: string } = {}) {
  const store = new MemoryNotificationStore();
  const sender = new RecordingSender();
  let now = SAT_1800;
  const svc = new NotificationsService(store, sender, () => now);
  const config = { get: (k: string) => (k === 'NOTIFICATIONS_SCHEDULER' ? opts.schedulerFlag : undefined) };
  const scheduler = new NotificationScheduler(store, svc, config as any);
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
  return { store, sender, scheduler, learner, run };
}

describe('NotificationScheduler daily nudge', () => {
  it("sends the daily reminder at the learner's hour and not an hour before", async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-11'], 18);
    expect((await run(SAT_1745)).sent).toBe(0);
    const r = await run(SAT_1800);
    expect(r.sent).toBe(1);
    expect(sender.calls[0].msg.title).toBe('Time to practise with Maya');
  });

  it('uses 18:00 when the learner never chose a time', async () => {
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
    await run(SAT_1800);
    expect(sender.calls[0].msg.title).toContain('2-day streak');
  });

  it('uses the learner’s daily goal in the reminder', async () => {
    const { sender, store, learner, run } = setup();
    await learner(A, ['2026-12-11']);
    store.goals.set(A, 15);
    await run(SAT_1800);
    expect(sender.calls[0].msg.body).toContain('15-minute');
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
      title: 'Your week with Maya',
      body: 'You practised 15 minutes on 3 days this week. Nice work. Ready for next week?',
    });
  });

  it('counts only the last 7 Colombo days (Monday to Sunday)', async () => {
    const { sender, learner, run } = setup();
    await learner(A, ['2026-12-06', '2026-12-13']); // last Sunday + today
    await run(SUN_1800);
    expect(sender.calls[0].msg.body).toContain('5 minutes on 1 day');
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
    const r = await run(SAT_1800, { dryRun: true });
    expect(r.planned).toEqual([{ userId: A, type: 'streak_risk' }]);
    expect(r.due).toBe(1);
    expect(sender.calls).toHaveLength(0);
    expect(store.log).toHaveLength(0);
  });

  it('the cron does nothing unless NOTIFICATIONS_SCHEDULER=on', async () => {
    const off = setup();
    let called = 0;
    off.scheduler.runDue = async () => (called++, { due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, planned: [] });
    await off.scheduler.tick();
    expect(called).toBe(0);
    const on = setup({ schedulerFlag: 'on' });
    on.scheduler.runDue = async () => (called++, { due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, planned: [] });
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
