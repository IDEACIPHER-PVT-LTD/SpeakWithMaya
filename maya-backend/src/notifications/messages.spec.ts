import { describe, expect, it } from 'vitest';
import { expiryFor, languageOf, nudgeMessage, weeklySummaryMessage } from './messages.js';
import type { PushMessage } from './senders/push-sender.js';

describe('languageOf', () => {
  it('languageOf maps profile values', () => {
    expect(languageOf('sinhala')).toBe('si');
    expect(languageOf(null)).toBe('si');
    expect(languageOf(undefined)).toBe('si');
    expect(languageOf('klingon')).toBe('si');
    expect(languageOf('english')).toBe('en');
    expect(languageOf('tamil')).toBe('en');
  });
});

describe('nudgeMessage', () => {
  it('Sinhala missed-you fills the days away', () => {
    expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 3 }, 'si').body).toBe(
      'අපි chat කරලා දැන් දවස් 3ක් වෙනවා නේද? අද විනාඩි 2ක පොඩි chat එකකින් ආයෙත් පටන් ගමුද? ❤️',
    );
  });

  it('Sinhala daily reminder is the user text', () => {
    expect(nudgeMessage('daily_reminder', { streak: 0, daysAway: 1 }, 'si')).toMatchObject({
      title: 'අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀',
      body: 'මායා එක්ක පොඩි chat එකක් කරමුද? විනාඩි කිහිපයක් English කතා කරමු! 😊',
      link: '/dashboard',
    });
  });

  it('English daily reminder', () => {
    expect(nudgeMessage('daily_reminder', { streak: 0, daysAway: 1 }, 'en')).toEqual({
      title: "Haven't chatted with Maya yet today? 👀",
      body: "How about a quick chat? Let's speak a little English together! 😊",
      link: '/dashboard',
    });
  });

  it('streak fills the number in both languages', () => {
    expect(nudgeMessage('streak_risk', { streak: 5, daysAway: 1 }, 'si').title).toBe('ඔයාගේ දවස් 5ක streak එක නැති කරගන්න එපා! 🔥');
    expect(nudgeMessage('streak_risk', { streak: 5, daysAway: 1 }, 'si').body).toBe(
      'දවස් 5ක් දිගටම practice කළා! අද පොඩි chat එකක් කරලා streak එක දිගටම තියාගමුද?',
    );
    expect(nudgeMessage('streak_risk', { streak: 5, daysAway: 1 }, 'en').title).toBe("Don't lose your 5-day streak! 🔥");
    expect(nudgeMessage('streak_risk', { streak: 5, daysAway: 1 }, 'en').body).toBe(
      '5 days of practice in a row! Want to keep it going with a quick chat with Maya today?',
    );
  });

  it('win-back uses the real days away', () => {
    expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 3 }, 'si').body).toContain('දවස් 3ක් වෙනවා නේද?');
    expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 3 }, 'en').body).toContain("It's been 3 days since");
    expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 1 }, 'en').body).toContain("It's been 1 day since");
    expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 3 }, 'si').title).toBe('මායාට ඔයාව මතක් වුණා 🥺');
  });
});

describe('weeklySummaryMessage', () => {
  it('weekly summary pluralises in English only', () => {
    expect(weeklySummaryMessage({ minutes: 23.7, days: 4 }, 'en').body.startsWith('4 days, 23 minutes!')).toBe(true);
    expect(weeklySummaryMessage({ minutes: 1, days: 1 }, 'en').body.startsWith('1 day, 1 minute!')).toBe(true);
    expect(weeklySummaryMessage({ minutes: 23, days: 4 }, 'si').body.startsWith('දවස් 4ක්, විනාඩි 23ක්!')).toBe(true);
    expect(weeklySummaryMessage({ minutes: 0, days: 0 }, 'si').title).toBe('මේ සතියේ අපි ආයෙත් පටන් ගමුද? ✨');
  });

  it('links to history with practice, dashboard without', () => {
    expect(weeklySummaryMessage({ minutes: 10, days: 2 }, 'en').link).toBe('/history');
    expect(weeklySummaryMessage({ minutes: 0.5, days: 1 }, 'en').link).toBe('/dashboard');
    expect(weeklySummaryMessage({ minutes: 0.5, days: 1 }, 'en').title).toBe('Shall we start fresh this week? ✨');
  });
});

describe('every message', () => {
  it('no message leaves a placeholder or names Google/Gemini, and fits a lock screen', () => {
    for (const lang of ['en', 'si'] as const) {
      const all: PushMessage[] = [
        ...(['daily_reminder', 'streak_risk', 'winback_3d'] as const).map((t) =>
          nudgeMessage(t, { streak: 3, daysAway: 3 }, lang),
        ),
        weeklySummaryMessage({ minutes: 10, days: 2 }, lang),
        weeklySummaryMessage({ minutes: 0, days: 0 }, lang),
      ];
      for (const m of all) {
        expect(`${m.title} ${m.body}`).not.toMatch(/[{}]|google|gemini/i);
        expect(m.title.length).toBeLessThanOrEqual(80);
        expect(m.body.length).toBeLessThanOrEqual(200);
        expect(m.link).toMatch(/^\/(?!\/)\S*$/);
      }
    }
  });
});

describe('expiryFor', () => {
  it('expiryFor', () => {
    const now = new Date('2026-12-13T09:00:00+05:30');
    expect(expiryFor('daily_reminder', now).toISOString()).toBe(new Date('2026-12-14T00:00:00+05:30').toISOString());
    expect(expiryFor('streak_risk', now).toISOString()).toBe(new Date('2026-12-14T00:00:00+05:30').toISOString());
    expect(expiryFor('winback_3d', now).getTime() - now.getTime()).toBe(2 * 86_400_000);
    expect(expiryFor('weekly_summary', now).getTime() - now.getTime()).toBe(7 * 86_400_000);
    expect(expiryFor('admin_test', now).getTime() - now.getTime()).toBe(3_600_000);
    expect(expiryFor('something_else', now).getTime() - now.getTime()).toBe(86_400_000);
  });

  it('midnight is Colombo midnight even late in the UTC day', () => {
    const late = new Date('2026-12-13T23:30:00+05:30'); // 18:00 UTC
    expect(expiryFor('daily_reminder', late).toISOString()).toBe(new Date('2026-12-14T00:00:00+05:30').toISOString());
  });
});
