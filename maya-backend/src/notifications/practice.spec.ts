import { describe, expect, it } from 'vitest';
import {
  chooseDailyNudge,
  colomboDate,
  daysSinceLastPractice,
  practiceDays,
  reminderHourOf,
  usualPracticeHour,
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

describe('usual practice hour', () => {
  const at = (iso: string, s = 120) => ({ startTime: new Date(iso), durationSeconds: s });
  it('usual hour is the lower median of the last 10 sessions (Colombo)', () => {
    expect(
      usualPracticeHour([at('2026-12-01T19:10:00+05:30'), at('2026-12-02T20:30:00+05:30'), at('2026-12-03T07:00:00+05:30')]),
    ).toBe(19);
    expect(usualPracticeHour([at('2026-12-01T19:10:00+05:30'), at('2026-12-02T20:30:00+05:30')])).toBe(19);
    expect(usualPracticeHour([])).toBeNull();
    expect(usualPracticeHour([at('2026-12-01T19:00:00+05:30', 30)])).toBeNull(); // shorter than 60 s
  });
  it('only the newest 10 sessions count', () => {
    const old = Array.from({ length: 10 }, (_, i) => at(`2026-11-0${(i % 9) + 1}T09:00:00+05:30`));
    const recent = Array.from({ length: 10 }, (_, i) => at(`2026-12-${String(i + 10).padStart(2, '0')}T18:00:00+05:30`));
    expect(usualPracticeHour([...old, ...recent])).toBe(18);
    expect(usualPracticeHour([...recent, ...old])).toBe(18);
  });
  it('reminderHourOf: picked wins, usual is clamped, default 18', () => {
    expect(reminderHourOf(12, 19)).toBe(12);
    expect(reminderHourOf(null, 19)).toBe(19);
    expect(reminderHourOf(null, 23)).toBe(20); // Review Focus 1
    expect(reminderHourOf(null, 6)).toBe(8);
    expect(reminderHourOf(22, null)).toBe(18); // invalid pick ignored
    expect(reminderHourOf(undefined, null)).toBe(18);
    expect(reminderHourOf(null, null)).toBe(18);
  });
});
