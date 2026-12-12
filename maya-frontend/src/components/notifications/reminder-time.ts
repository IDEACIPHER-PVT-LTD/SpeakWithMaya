/** Reminder times on offer. Quiet hours are 9 PM to 8 AM, so 8 PM is the latest. */
export const REMINDER_TIMES = [
  { hour: 8, label: 'Morning' },
  { hour: 12, label: 'Lunchtime' },
  { hour: 18, label: 'Evening' },
  { hour: 20, label: 'Night' },
] as const;

export const DEFAULT_REMINDER_HOUR = 18;

/** The backend sends null until the learner picks a time; the app shows (and sends) 6 PM then. */
export function reminderHourOrDefault(hour: number | null | undefined): number {
  return typeof hour === 'number' ? hour : DEFAULT_REMINDER_HOUR;
}

/** The standard times, plus the saved one if it is not among them. */
export function reminderTimeOptions(saved: number | null): { hour: number; label?: string }[] {
  const options: { hour: number; label?: string }[] = [...REMINDER_TIMES];
  if (saved !== null && !options.some((o) => o.hour === saved)) options.push({ hour: saved });
  return options;
}

export function formatHour(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? 'AM' : 'PM'}`;
}
