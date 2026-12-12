import { describe, expect, it } from 'vitest';
import { nudgeMessage, weeklySummaryMessage } from './messages.js';
import type { PushMessage } from './senders/push-sender.js';

describe('nudgeMessage', () => {
  it('daily_reminder', () => {
    expect(nudgeMessage('daily_reminder', { dailyGoal: 15, streak: 0 })).toEqual({
      title: 'Time to practise with Maya',
      body: 'Your 15-minute practice is waiting. One chat today keeps you improving.',
      link: '/dashboard',
    });
  });

  it('daily_reminder falls back to a 10-minute goal', () => {
    expect(nudgeMessage('daily_reminder', { dailyGoal: 0, streak: 0 }).body).toContain('Your 10-minute practice');
  });

  it('streak_risk', () => {
    expect(nudgeMessage('streak_risk', { dailyGoal: 10, streak: 4 })).toEqual({
      title: 'Keep your 4-day streak',
      body: "You've practised 4 days in a row. One quick chat today keeps it going.",
      link: '/dashboard',
    });
  });

  it('winback_3d', () => {
    expect(nudgeMessage('winback_3d', { dailyGoal: 10, streak: 0 })).toEqual({
      title: 'Maya misses you',
      body: "It's been 3 days. A 2-minute chat today keeps your English fresh.",
      link: '/dashboard',
    });
  });
});

describe('weeklySummaryMessage', () => {
  it('with practice: minutes rounded down, links to history', () => {
    expect(weeklySummaryMessage({ minutes: 42.9, days: 3 })).toEqual({
      title: 'Your week with Maya',
      body: 'You practised 42 minutes on 3 days this week. Nice work. Ready for next week?',
      link: '/history',
    });
  });

  it('"1 day" and "1 minute" are singular', () => {
    expect(weeklySummaryMessage({ minutes: 1, days: 1 }).body).toBe(
      'You practised 1 minute on 1 day this week. Nice work. Ready for next week?',
    );
  });

  it('no practice: a restart message to the dashboard', () => {
    expect(weeklySummaryMessage({ minutes: 0, days: 0 })).toEqual({
      title: 'A new week with Maya',
      body: 'No practice this week yet. A short chat today is a great restart.',
      link: '/dashboard',
    });
  });

  it('under a minute counts as no practice', () => {
    expect(weeklySummaryMessage({ minutes: 0.5, days: 1 }).title).toBe('A new week with Maya');
  });
});

describe('every message', () => {
  const all: PushMessage[] = [
    nudgeMessage('daily_reminder', { dailyGoal: 999, streak: 0 }),
    nudgeMessage('streak_risk', { dailyGoal: 10, streak: 365 }),
    nudgeMessage('winback_3d', { dailyGoal: 10, streak: 0 }),
    weeklySummaryMessage({ minutes: 10_000, days: 7 }),
    weeklySummaryMessage({ minutes: 0, days: 0 }),
  ];
  it('has no leftover placeholders, fits on a lock screen and links inside the app', () => {
    for (const m of all) {
      expect(m.title + m.body).not.toMatch(/[{}]/);
      expect(m.title.length).toBeLessThanOrEqual(80);
      expect(m.body.length).toBeLessThanOrEqual(200);
      expect(m.link).toMatch(/^\/(?!\/)\S*$/);
      expect(m.title + m.body).not.toMatch(/google|gemini/i);
    }
  });
});
