export type DotLabel = 'M' | 'T' | 'W' | 'F' | 'S';
export interface WeekDot {
  label: DotLabel;
  done: boolean;
}

const LABELS: DotLabel[] = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_MS = 86_400_000;

/** Monday to Sunday of the week that contains `to` (YYYY-MM-DD), each marked when practised. */
export function weekDots(practisedDays: string[], to: string): WeekDot[] {
  const end = Date.parse(`${to}T00:00:00Z`);
  const mondayOffset = (new Date(end).getUTCDay() + 6) % 7; // 0 = Monday
  const monday = end - mondayOffset * DAY_MS;
  const done = new Set(practisedDays);
  return LABELS.map((label, i) => ({ label, done: done.has(new Date(monday + i * DAY_MS).toISOString().slice(0, 10)) }));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (day: string) => {
  const [, m, d] = day.split('-').map(Number);
  return { d, m: MONTHS[m - 1] };
};

/** "7 to 13 Dec", or "30 Nov to 6 Dec" across months (canvas WeekSheet). */
export function weekRangeLabel(from: string, to: string): string {
  const a = parts(from);
  const b = parts(to);
  return a.m === b.m ? `${a.d} to ${b.d} ${b.m}` : `${a.d} ${a.m} to ${b.d} ${b.m}`;
}

/** "You practised **4 days**" with the days in blue (canvas WeekSheet); the plain title for a week with none. */
export function weekTitle(days: number): { lead: string; highlight: string } {
  if (days <= 0) return { lead: 'Your week with Maya', highlight: '' };
  return { lead: 'You practised ', highlight: days === 1 ? '1 day' : `${days} days` };
}
