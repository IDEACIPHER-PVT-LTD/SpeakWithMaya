import { describe, expect, it } from 'vitest';
import { decide, inHoldout, isQuietHours, quietHoursEnd, type LogEntry, type PolicyInput } from './notification-policy.js';

// 2026-12-12 12:00 Colombo (UTC+5:30) = 06:30 UTC: daytime, not quiet hours.
const NOON = new Date('2026-12-12T06:30:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A user id that is NOT in the holdout for the types used below. */
function nonHoldoutUser(types: string[]): string {
  for (let i = 0; i < 1000; i++) {
    const id = `user-${i}`;
    if (types.every((t) => !inHoldout(id, t))) return id;
  }
  throw new Error('no non-holdout user found');
}
const USER = nonHoldoutUser(['streak_risk', 'daily_reminder', 'weekly_summary', 'offer_e2', 'offer_e5', 'level_done']);

function input(over: Partial<PolicyInput> = {}): PolicyInput {
  return {
    now: NOON,
    userId: USER,
    type: 'daily_reminder',
    category: 'reminders',
    cooldownHours: 0,
    prefs: { reminders: true, progress: true, offers: false, offersConsentAt: null },
    killSwitch: false,
    recent: [],
    lastPracticeAt: null,
    ...over,
  };
}

function sent(type: string, category: LogEntry['category'], agoMs: number, opened = true): LogEntry {
  const sentAt = new Date(NOON.getTime() - agoMs);
  return { type, category, status: 'sent', sentAt, openedAt: opened ? sentAt : null };
}

describe('isQuietHours (Asia/Colombo, 21:00–08:00)', () => {
  it('20:59 Colombo is not quiet', () => expect(isQuietHours(new Date('2026-12-12T15:29:00Z'))).toBe(false));
  it('21:00 Colombo is quiet', () => expect(isQuietHours(new Date('2026-12-12T15:30:00Z'))).toBe(true));
  it('07:59 Colombo is quiet', () => expect(isQuietHours(new Date('2026-12-13T02:29:00Z'))).toBe(true));
  it('08:00 Colombo is not quiet', () => expect(isQuietHours(new Date('2026-12-13T02:30:00Z'))).toBe(false));
});

describe('inHoldout', () => {
  it('is stable for the same user and type', () => {
    const first = inHoldout('u1', 'b2');
    expect(inHoldout('u1', 'b2')).toBe(first);
    expect(inHoldout('u1', 'b2')).toBe(first);
  });

  it('puts about 10% of users in the holdout', () => {
    let held = 0;
    for (let i = 0; i < 10_000; i++) if (inHoldout(`random-${i}-${i * 7919}`, 'streak_risk')) held++;
    expect(held / 10_000).toBeGreaterThanOrEqual(0.08);
    expect(held / 10_000).toBeLessThanOrEqual(0.12);
  });
});

describe('decide', () => {
  it('allows a normal reminder in the daytime', () => {
    expect(decide(input())).toEqual({ send: true, holdout: false });
  });

  it('always sends transactional, even with the kill switch, opt-outs and quiet hours', () => {
    const d = decide(
      input({
        category: 'transactional',
        type: 'payment_failed',
        killSwitch: true,
        now: new Date('2026-12-12T17:00:00Z'),
        prefs: { reminders: false, progress: false, offers: false, offersConsentAt: null },
      }),
    );
    expect(d).toEqual({ send: true, holdout: false });
  });

  it('kill switch skips non-transactional', () => {
    expect(decide(input({ killSwitch: true }))).toEqual({ send: false, reason: 'kill_switch', holdout: false });
  });

  it('respects a category turned off', () => {
    const prefs = { reminders: false, progress: true, offers: false, offersConsentAt: null };
    expect(decide(input({ prefs }))).toMatchObject({ send: false, reason: 'opted_out' });
  });

  it('never sends offers without a consent record, even if offers is on', () => {
    const prefs = { reminders: true, progress: true, offers: true, offersConsentAt: null };
    expect(decide(input({ category: 'offers', type: 'offer_e2', prefs }))).toMatchObject({ send: false, reason: 'opted_out' });
  });

  it('sends offers with consent', () => {
    const prefs = { reminders: true, progress: true, offers: true, offersConsentAt: '2026-12-01T00:00:00Z' };
    expect(decide(input({ category: 'offers', type: 'offer_e2', prefs }))).toEqual({ send: true, holdout: false });
  });

  it('skips during quiet hours', () => {
    expect(decide(input({ now: new Date('2026-12-12T16:00:00Z') }))).toMatchObject({ send: false, reason: 'quiet_hours' });
  });

  it('skips users in the holdout and marks them', () => {
    let held = '';
    for (let i = 0; i < 1000 && !held; i++) if (inHoldout(`h-${i}`, 'daily_reminder')) held = `h-${i}`;
    expect(decide(input({ userId: held }))).toEqual({ send: false, reason: 'holdout', holdout: true });
  });

  it('applies caps before the holdout, so held-out rows are only ones that would have been sent', () => {
    let held = '';
    for (let i = 0; i < 1000 && !held; i++) if (inHoldout(`h-${i}`, 'daily_reminder')) held = `h-${i}`;
    const recent = [sent('daily_reminder', 'reminders', 2 * HOUR)];
    expect(decide(input({ userId: held, recent }))).toEqual({ send: false, reason: 'daily_cap', holdout: false });
  });

  it('respects the per-type cool-down', () => {
    const recent = [sent('daily_reminder', 'reminders', 20 * HOUR)];
    expect(decide(input({ cooldownHours: 22, recent }))).toMatchObject({ send: false, reason: 'cooldown' });
    expect(decide(input({ cooldownHours: 18, recent }))).toMatchObject({ send: true });
  });

  it('allows one reminder per Colombo day', () => {
    const recent = [sent('streak_risk', 'reminders', 2 * HOUR)];
    expect(decide(input({ recent }))).toMatchObject({ send: false, reason: 'daily_cap' });
  });

  it('counts reminders and progress separately for the daily cap', () => {
    const recent = [sent('streak_risk', 'reminders', 2 * HOUR)];
    expect(decide(input({ category: 'progress', type: 'level_done', recent }))).toMatchObject({ send: true });
  });

  it('a reminder yesterday does not block today (Colombo day boundary)', () => {
    const recent = [sent('streak_risk', 'reminders', 13 * HOUR)]; // 23:00 Colombo yesterday
    expect(decide(input({ recent }))).toMatchObject({ send: true });
  });

  it('never sends an offer on the same Colombo day as a reminder', () => {
    const prefs = { reminders: true, progress: true, offers: true, offersConsentAt: '2026-12-01T00:00:00Z' };
    const recent = [sent('streak_risk', 'reminders', 2 * HOUR)];
    expect(decide(input({ category: 'offers', type: 'offer_e2', prefs, recent }))).toMatchObject({ send: false, reason: 'daily_cap' });
  });

  it('allows at most one offer every 3 days', () => {
    const prefs = { reminders: true, progress: true, offers: true, offersConsentAt: '2026-12-01T00:00:00Z' };
    const recent = [sent('offer_e5', 'offers', 2 * DAY)];
    expect(decide(input({ category: 'offers', type: 'offer_e2', prefs, recent }))).toMatchObject({ send: false, reason: 'offer_cap' });
  });

  it('allows at most two offers in 7 days', () => {
    const prefs = { reminders: true, progress: true, offers: true, offersConsentAt: '2026-12-01T00:00:00Z' };
    const recent = [sent('offer_e5', 'offers', 3.5 * DAY), sent('offer_e2', 'offers', 6.5 * DAY)];
    expect(decide(input({ category: 'offers', type: 'offer_e2', prefs, recent }))).toMatchObject({ send: false, reason: 'offer_cap' });
  });

  it('allows at most 5 non-transactional pushes a week', () => {
    const recent = [1, 2, 3, 4, 5].map((d) => sent('level_done', 'progress', d * DAY + HOUR));
    expect(decide(input({ recent }))).toMatchObject({ send: false, reason: 'weekly_cap' });
  });

  it('transactional sends do not count toward the weekly cap', () => {
    const recent = [1, 2, 3, 4, 5].map((d) => sent('renewal_soon', 'transactional', d * DAY + HOUR));
    expect(decide(input({ recent }))).toMatchObject({ send: true });
  });

  it('skipped attempts do not count toward caps', () => {
    const recent: LogEntry[] = [
      { type: 'streak_risk', category: 'reminders', status: 'skipped:quiet_hours', sentAt: new Date(NOON.getTime() - HOUR), openedAt: null },
    ];
    expect(decide(input({ recent }))).toMatchObject({ send: true });
  });

  it('after 10 unopened in a row, only the weekly summary may go', () => {
    const recent = Array.from({ length: 10 }, (_, i) => sent('level_done', 'progress', (i + 8) * DAY, false));
    expect(decide(input({ recent }))).toMatchObject({ send: false, reason: 'backoff' });
    expect(decide(input({ category: 'progress', type: 'weekly_summary', recent }))).toMatchObject({ send: true });
  });

  it('after 5 unopened in a row, waits 48 hours between sends', () => {
    const old = Array.from({ length: 4 }, (_, i) => sent('level_done', 'progress', (i + 8) * DAY, false));
    const recent = [sent('level_done', 'progress', 30 * HOUR, false), ...old];
    expect(decide(input({ recent }))).toMatchObject({ send: false, reason: 'backoff' });
    const later = [sent('level_done', 'progress', 50 * HOUR, false), ...old];
    expect(decide(input({ recent: later }))).toMatchObject({ send: true });
  });

  it('an opened notification resets the unopened streak', () => {
    const unopened = Array.from({ length: 6 }, (_, i) => sent('level_done', 'progress', (i + 9) * DAY, false));
    const recent = [sent('level_done', 'progress', 8 * DAY, true), ...unopened];
    expect(decide(input({ recent }))).toMatchObject({ send: true });
  });

  it('skips a reminder when the learner practised in the last 2 hours', () => {
    expect(decide(input({ lastPracticeAt: new Date(NOON.getTime() - 90 * 60_000) }))).toMatchObject({
      send: false,
      reason: 'recently_active',
    });
    expect(decide(input({ lastPracticeAt: new Date(NOON.getTime() - 3 * HOUR) }))).toMatchObject({ send: true });
  });

  it('recent practice does not block progress messages', () => {
    const d = decide(input({ category: 'progress', type: 'level_done', lastPracticeAt: new Date(NOON.getTime() - 10 * 60_000) }));
    expect(d).toMatchObject({ send: true });
  });
});

describe('Phase 2 alignment: 2-a-day cap and quiet hours end', () => {
  it('daily cap: a third non-billing push the same day is skipped', () => {
    // An offer and a progress push today; the per-category rules alone would still let a reminder through.
    const recent = [sent('offer_e2', 'offers', 3 * HOUR), sent('level_done', 'progress', 1 * HOUR)];
    expect(decide(input({ recent }))).toMatchObject({ send: false, reason: 'daily_cap' });
  });

  it('two pushes from yesterday do not count toward today', () => {
    const recent = [sent('daily_reminder', 'reminders', 13 * HOUR), sent('level_done', 'progress', 14 * HOUR)];
    expect(decide(input({ recent }))).toMatchObject({ send: true });
  });

  it('billing does not count toward the cap and is never capped', () => {
    const recent = [sent('renewal_soon', 'transactional', 2 * HOUR), sent('payment_ok', 'transactional', 1 * HOUR)];
    expect(decide(input({ recent }))).toMatchObject({ send: true });
    const full = [sent('daily_reminder', 'reminders', 2 * HOUR), sent('level_done', 'progress', 1 * HOUR)];
    expect(decide(input({ category: 'transactional', type: 'renewal_soon', recent: full }))).toMatchObject({ send: true });
  });

  it('quietHoursEnd', () => {
    expect(quietHoursEnd(new Date('2026-12-13T23:30:00+05:30')).toISOString()).toBe(new Date('2026-12-14T08:00:00+05:30').toISOString());
    expect(quietHoursEnd(new Date('2026-12-13T06:00:00+05:30')).toISOString()).toBe(new Date('2026-12-13T08:00:00+05:30').toISOString());
    expect(quietHoursEnd(new Date('2026-12-13T21:00:00+05:30')).toISOString()).toBe(new Date('2026-12-14T08:00:00+05:30').toISOString());
    expect(quietHoursEnd(new Date('2026-12-13T08:00:00+05:30')).toISOString()).toBe(new Date('2026-12-13T08:00:00+05:30').toISOString());
  });
});
