import { describe, expect, it } from 'vitest';
import { USUAL_TIME_LABEL, describeReminderTime, formatHour, reminderTimeOptions } from './reminder-time';

describe('reminder time', () => {
  it('offers "My usual time" first, then the four standard times', () => {
    const options = reminderTimeOptions(null);
    expect(options.map((o) => o.hour)).toEqual([null, 8, 12, 18, 20]);
    expect(options[0].label).toBe('My usual time');
    expect(USUAL_TIME_LABEL).toBe('My usual time');
  });

  it('adds a saved time that is not one of the four', () => {
    expect(reminderTimeOptions(15).map((o) => o.hour)).toEqual([null, 8, 12, 18, 20, 15]);
  });

  it('describes the reminder time for the confirmation text', () => {
    expect(describeReminderTime(null)).toBe('the time you usually practise');
    expect(describeReminderTime(18)).toBe('6 PM');
  });

  it('formats hours', () => {
    expect(formatHour(8)).toBe('8 AM');
    expect(formatHour(12)).toBe('12 PM');
    expect(formatHour(20)).toBe('8 PM');
  });
});
