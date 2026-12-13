/**
 * When an admin's own automatic message goes out (Admin › Notifications): daily, on one weekday,
 * or on one day of the month, at a whole hour in Colombo time. One run per day at most; a run
 * missed at its hour (server down) still goes later the same day, never the next.
 */

export type Frequency = 'daily' | 'weekly' | 'monthly';

export const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'monthly'];
/** Hours a run may be set for: pushes between 9 PM and 8 AM would only wait until morning. */
export const FIRST_HOUR = 8;
export const LAST_HOUR = 20;
/** Days 29 to 31 are missing from some months. */
export const LAST_MONTH_DAY = 28;

export interface Schedule {
  frequency: Frequency;
  /** 8 to 20, Colombo time. */
  hour: number;
  /** Weekly only: 0 Sunday … 6 Saturday. */
  weekday: number | null;
  /** Monthly only: 1 to 28. */
  monthDay: number | null;
}

export interface ColomboClock {
  date: string;
  weekday: number;
  monthDay: number;
  hour: number;
}

const OFFSET_MS = 5.5 * 3_600_000;

export function colomboClock(now: Date): ColomboClock {
  const local = new Date(now.getTime() + OFFSET_MS);
  return {
    date: local.toISOString().slice(0, 10),
    weekday: local.getUTCDay(),
    monthDay: local.getUTCDate(),
    hour: local.getUTCHours(),
  };
}

/** The day a run belongs to: one run per Colombo date. */
export function periodKey(c: ColomboClock): string {
  return c.date;
}

/** Whether the message should go now, given the date of its last run (Colombo). */
export function isDue(s: Schedule, c: ColomboClock, lastRunOn: string | null): boolean {
  if (lastRunOn === periodKey(c)) return false;
  if (c.hour < s.hour) return false;
  if (s.frequency === 'weekly') return c.weekday === s.weekday;
  if (s.frequency === 'monthly') return c.monthDay === s.monthDay;
  return true;
}
