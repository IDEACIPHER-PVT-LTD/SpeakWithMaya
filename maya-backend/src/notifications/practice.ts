/**
 * Practice days, streaks and which daily nudge to send. Pure functions; all days are calendar
 * days in Asia/Colombo written as YYYY-MM-DD.
 */

export interface PracticeSession {
  startTime: Date;
  durationSeconds: number;
}

export type DailyNudge = 'winback_3d' | 'streak_risk' | 'daily_reminder';

/** A session shorter than this does not count as practice. */
export const MIN_PRACTICE_SECONDS = 60;

const colomboDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Colombo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function colomboDate(d: Date): string {
  return colomboDay.format(d);
}

/** Days between two YYYY-MM-DD dates (b - a). */
function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function practiceDays(sessions: PracticeSession[]): Set<string> {
  const out = new Set<string>();
  for (const s of sessions) if (s.durationSeconds >= MIN_PRACTICE_SECONDS) out.add(colomboDate(s.startTime));
  return out;
}

/** Days in a row with practice, counting back from yesterday (today is not counted). */
export function streakEndingYesterday(days: Set<string>, today: string): number {
  let n = 0;
  while (days.has(addDays(today, -(n + 1)))) n++;
  return n;
}

/** Whole days since the last practice day (0 = today), or null if never. Future days are ignored. */
export function daysSinceLastPractice(days: Set<string>, today: string): number | null {
  let best: number | null = null;
  for (const d of days) {
    const diff = dayDiff(d, today);
    if (diff >= 0 && (best === null || diff < best)) best = diff;
  }
  return best;
}

/**
 * One nudge a day at most. Never practised, practised today, or away 4+ days → none
 * (getting-started and longer win-backs come in Phase 3).
 */
export function chooseDailyNudge(days: Set<string>, today: string): DailyNudge | null {
  const since = daysSinceLastPractice(days, today);
  if (since === null || since === 0) return null;
  if (since === 3) return 'winback_3d';
  if (since > 3) return null;
  return streakEndingYesterday(days, today) >= 2 ? 'streak_risk' : 'daily_reminder';
}
