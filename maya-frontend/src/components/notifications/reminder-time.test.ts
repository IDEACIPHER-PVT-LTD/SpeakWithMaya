import { describe, expect, it } from 'vitest';
import { formatHour, reminderHourOrDefault, reminderTimeOptions } from './reminder-time';

describe('reminder time', () => {
  it('uses 6 PM when the learner never chose a time (backend sends null)', () => {
    expect(reminderHourOrDefault(null)).toBe(18);
    expect(reminderHourOrDefault(undefined)).toBe(18);
    expect(reminderHourOrDefault(20)).toBe(20);
  });

  it('offers the four standard times when there is no saved time, never a midnight pill', () => {
    expect(reminderTimeOptions(null).map((o) => o.hour)).toEqual([8, 12, 18, 20]);
  });

  it('adds a saved time that is not one of the four', () => {
    expect(reminderTimeOptions(15).map((o) => o.hour)).toEqual([8, 12, 18, 20, 15]);
  });

  it('formats hours', () => {
    expect(formatHour(8)).toBe('8 AM');
    expect(formatHour(12)).toBe('12 PM');
    expect(formatHour(20)).toBe('8 PM');
  });
});
