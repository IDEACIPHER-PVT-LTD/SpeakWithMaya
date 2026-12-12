import { describe, expect, it } from 'vitest';
import {
  chooseDailyNudge,
  colomboDate,
  daysSinceLastPractice,
  practiceDays,
  streakEndingYesterday,
  type PracticeSession,
} from './practice.js';

const TODAY = '2026-12-12';
const days = (...d: string[]) => new Set(d);
/** A 5-minute session at 10:00 Colombo (04:30 UTC) on the given date. */
const on = (date: string): PracticeSession => ({ startTime: new Date(`${date}T04:30:00Z`), durationSeconds: 300 });

describe('colomboDate / practiceDays', () => {
  it('a 23:50 Colombo session on the 11th counts for the 11th, a 00:10 session on the 12th for the 12th', () => {
    expect(colomboDate(new Date('2026-12-11T18:20:00Z'))).toBe('2026-12-11');
    expect(colomboDate(new Date('2026-12-11T18:40:00Z'))).toBe('2026-12-12');
    const d = practiceDays([
      { startTime: new Date('2026-12-11T18:20:00Z'), durationSeconds: 120 },
      { startTime: new Date('2026-12-11T18:40:00Z'), durationSeconds: 120 },
    ]);
    expect([...d].sort()).toEqual(['2026-12-11', '2026-12-12']);
  });

  it('sessions under 60 s are not practice', () => {
    expect(practiceDays([{ startTime: new Date('2026-12-11T04:30:00Z'), durationSeconds: 59 }]).size).toBe(0);
    expect(practiceDays([{ startTime: new Date('2026-12-11T04:30:00Z'), durationSeconds: 60 }]).size).toBe(1);
  });
});

describe('streakEndingYesterday', () => {
  it('practised 9, 10, 11 → 3; practised 10, 11 and today → 2 (today not counted); gap on the 10th → 1', () => {
    expect(streakEndingYesterday(days('2026-12-09', '2026-12-10', '2026-12-11'), TODAY)).toBe(3);
    expect(streakEndingYesterday(days('2026-12-10', '2026-12-11', TODAY), TODAY)).toBe(2);
    expect(streakEndingYesterday(days('2026-12-09', '2026-12-11'), TODAY)).toBe(1);
    expect(streakEndingYesterday(days('2026-12-10'), TODAY)).toBe(0);
  });

  it('counts across a month boundary', () => {
    expect(streakEndingYesterday(days('2026-11-30', '2026-12-01'), '2026-12-02')).toBe(2);
  });
});

describe('daysSinceLastPractice', () => {
  it('null when never, 0 when today, otherwise whole Colombo days', () => {
    expect(daysSinceLastPractice(days(), TODAY)).toBeNull();
    expect(daysSinceLastPractice(days(TODAY), TODAY)).toBe(0);
    expect(daysSinceLastPractice(days('2026-12-01', '2026-12-09'), TODAY)).toBe(3);
  });
});

describe('chooseDailyNudge', () => {
  const pick = (...d: string[]) => chooseDailyNudge(practiceDays(d.map(on)), TODAY);
  it('practised today → null', () => expect(pick('2026-12-11', TODAY)).toBeNull());
  it('never practised → null', () => expect(pick()).toBeNull());
  it('last practice 3 days ago → winback_3d', () => expect(pick('2026-12-09')).toBe('winback_3d'));
  it('last practice 6 days ago → null', () => expect(pick('2026-12-06')).toBeNull());
  it('last practice 9 days ago → null', () => expect(pick('2026-12-03')).toBeNull());
  it('2-day streak ending yesterday → streak_risk', () => expect(pick('2026-12-10', '2026-12-11')).toBe('streak_risk'));
  it('only yesterday → daily_reminder', () => expect(pick('2026-12-11')).toBe('daily_reminder'));
  it('only 2 days ago → daily_reminder', () => expect(pick('2026-12-10')).toBe('daily_reminder'));
});
