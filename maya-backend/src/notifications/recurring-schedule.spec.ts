import { describe, expect, it } from 'vitest';
import { colomboClock, isDue, periodKey, type Schedule } from './recurring-schedule.js';

// 2026-12-14 is a Monday. Colombo is UTC+05:30.
const at = (iso: string) => colomboClock(new Date(iso));

describe('colomboClock', () => {
  it('reads date, weekday (0 Sunday), day of month and hour in Colombo time', () => {
    expect(at('2026-12-14T03:30:00Z')).toEqual({ date: '2026-12-14', weekday: 1, monthDay: 14, hour: 9 });
    // 20:00 UTC on Sunday is 01:30 Monday in Colombo.
    expect(at('2026-12-13T20:00:00Z')).toEqual({ date: '2026-12-14', weekday: 1, monthDay: 14, hour: 1 });
  });
});

describe('isDue', () => {
  const daily: Schedule = { frequency: 'daily', hour: 18, weekday: null, monthDay: null };

  it('daily: due from its hour on, once a day', () => {
    expect(isDue(daily, at('2026-12-14T12:00:00Z'), null)).toBe(false); // 17:30
    expect(isDue(daily, at('2026-12-14T12:30:00Z'), null)).toBe(true); // 18:00
    expect(isDue(daily, at('2026-12-14T15:00:00Z'), '2026-12-14')).toBe(false); // already ran today
    expect(isDue(daily, at('2026-12-15T12:30:00Z'), '2026-12-14')).toBe(true); // next day
  });

  it('a run missed at its hour still goes later the same day, not the next', () => {
    expect(isDue(daily, at('2026-12-14T15:20:00Z'), '2026-12-13')).toBe(true); // 20:50, server was down at 18:00
  });

  it('weekly: only on its day', () => {
    const monday: Schedule = { frequency: 'weekly', hour: 9, weekday: 1, monthDay: null };
    expect(isDue(monday, at('2026-12-14T04:00:00Z'), null)).toBe(true);
    expect(isDue(monday, at('2026-12-15T04:00:00Z'), null)).toBe(false);
    expect(isDue(monday, at('2026-12-21T04:00:00Z'), '2026-12-14')).toBe(true);
  });

  it('monthly: only on its day of the month', () => {
    const first: Schedule = { frequency: 'monthly', hour: 10, weekday: null, monthDay: 1 };
    expect(isDue(first, at('2027-01-01T05:00:00Z'), null)).toBe(true);
    expect(isDue(first, at('2027-01-02T05:00:00Z'), null)).toBe(false);
    expect(isDue(first, at('2027-01-01T05:00:00Z'), '2027-01-01')).toBe(false);
  });
});

describe('periodKey', () => {
  it('is the Colombo date a run belongs to', () => {
    expect(periodKey(at('2026-12-14T12:30:00Z'))).toBe('2026-12-14');
  });
});
