import { describe, expect, it } from 'vitest';
import { inAppMessage, type WeekStats } from './in-app-messages.js';

const week = (over: Partial<WeekStats> = {}): WeekStats => ({
  days: 4,
  minutes: 23,
  xp: 120,
  practisedDays: ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-13'],
  from: '2026-12-07',
  to: '2026-12-13',
  ...over,
});
const ctx = { streak: 3, daysAway: 3 };

describe('inAppMessage', () => {
  it('daily_reminder goes to the bell in Sinhala and opens Home', () => {
    const m = inAppMessage('daily_reminder', ctx);
    expect(m.surface).toBe('bell');
    expect(m.title).toBe('අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀');
    expect(m.cta).toBeNull();
    expect(m.action).toEqual({ kind: 'route', target: '/dashboard' });
  });

  it('streak_risk fills the streak', () => {
    const m = inAppMessage('streak_risk', ctx);
    expect(m.surface).toBe('bell');
    expect(m.title).toBe('ඔයාගේ දවස් 3ක streak එක නැති කරගන්න එපා! 🔥');
  });

  it('winback_3d fills the days away', () => {
    const m = inAppMessage('winback_3d', ctx);
    expect(m.surface).toBe('bell');
    expect(m.body).toContain('දවස් 3ක් වෙනවා නේද?');
  });

  it('weekly_report is an English For-you card with the week numbers', () => {
    const w = week();
    const m = inAppMessage('weekly_report', { ...ctx, week: w });
    expect(m).toMatchObject({
      surface: 'foryou',
      priority: 30,
      title: 'Your week with Maya',
      body: '4 days · 23 minutes · +120 XP',
      cta: 'View',
      action: { kind: 'week' },
    });
    expect(m.payload).toEqual(w);
  });

  it('weekly_report uses singular forms and leaves out 0 XP', () => {
    const m = inAppMessage('weekly_report', { ...ctx, week: week({ days: 1, minutes: 1, xp: 0 }) });
    expect(m.body).toBe('1 day · 1 minute');
  });

  it('weekly_report with no practice goes to the bell only, with no button', () => {
    const m = inAppMessage('weekly_report', { ...ctx, week: week({ days: 0, minutes: 0, xp: 0, practisedDays: [] }) });
    expect(m).toMatchObject({ surface: 'bell', title: 'Your week with Maya', body: 'No chats yet this week.', cta: null, action: null });
  });

  it('admin_test is a toast', () => {
    const m = inAppMessage('admin_test', ctx);
    expect(m).toMatchObject({ surface: 'toast', title: 'Test notification', body: 'මේ test එකක්.' });
  });
});
