/** Reminder times on offer. Quiet hours are 9 PM to 8 AM, so 8 PM is the latest. */
export const REMINDER_TIMES = [
  { hour: 8, label: 'Morning' },
  { hour: 12, label: 'Lunchtime' },
  { hour: 18, label: 'Evening' },
  { hour: 20, label: 'Night' },
] as const;

/**
 * No fixed time (saved as null): Maya reminds around the hour the learner usually practises
 * (6 PM until there is practice to go by). The default in both the popup and settings.
 */
export const USUAL_TIME_LABEL = 'My usual time';

/** `hour: null` is "My usual time". */
export type ReminderTimeOption = { hour: number | null; label?: string };

/** "My usual time", the standard times, plus the saved one if it is not among them. */
export function reminderTimeOptions(saved: number | null): ReminderTimeOption[] {
  const options: ReminderTimeOption[] = [{ hour: null, label: USUAL_TIME_LABEL }, ...REMINDER_TIMES];
  if (saved !== null && !options.some((o) => o.hour === saved)) options.push({ hour: saved });
  return options;
}

/** For "Maya will remind you around …". */
export function describeReminderTime(hour: number | null): string {
  return hour === null ? 'the time you usually practise' : formatHour(hour);
}

export function formatHour(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? 'AM' : 'PM'}`;
}
