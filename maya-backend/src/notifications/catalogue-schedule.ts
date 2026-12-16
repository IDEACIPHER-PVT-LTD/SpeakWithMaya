import type { CatalogueCtx, CatalogueType } from './catalogue.js';
import { colomboDate, daysSinceLastPractice, MIN_PRACTICE_SECONDS, practiceDays, type PracticeSession } from './practice.js';

/**
 * Which time-based catalogue rows are due for one learner right now (pure). The scheduler calls it
 * every 15 minutes; dedupe keys make each row happen once. Rules: approved doc, catalogue table.
 */

export interface SubscriptionFacts {
  status: string;
  introCyclesRemaining: number;
  installmentsPaid: number;
  /** YYYY-MM-DD. */
  nextBillingDate: string | null;
}

export interface LearnerFacts {
  now: Date;
  /** The hour reminders go out for this learner (their pick, else usual hour). */
  reminderHour: number;
  /** Sessions of the last 14 days (at least 60 s each). */
  sessions: PracticeSession[];
  signupAt: Date | null;
  tier: string | null;
  planStatus: string | null;
  /** End of the current period (profiles.minutes_reset_at). */
  periodEnd: Date | null;
  allowanceMinutes?: number | null;
  usedMinutes?: number | null;
  sub: SubscriptionFacts | null;
  remindersOn: boolean;
  offersOn: boolean;
  /** Last time the learner opened the intro offer without buying. */
  offerViewedAt: Date | null;
}

export interface DueRow {
  type: CatalogueType;
  ctx: CatalogueCtx;
  key: string;
}

/** Starter talk time a day (profiles.monthly_minutes_allowance for Starter). */
export const STARTER_DAILY_MINUTES = 5;
export const BILLING_HOUR = 10;
export const MINUTES_BACK_HOUR = 8;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** First call nudge: from 2 h after sign-up; a sign-up late at night still gets it the next day. */
const FIRST_CALL_FROM_MS = 2 * HOUR;
const FIRST_CALL_UNTIL_MS = 26 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', hourCycle: 'h23' });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const shortDate = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

function minutesOn(sessions: PracticeSession[], day: string): number {
  return sessions.filter((s) => s.durationSeconds >= MIN_PRACTICE_SECONDS && colomboDate(s.startTime) === day).reduce((m, s) => m + s.durationSeconds, 0) / 60;
}

/** Monday (YYYY-MM-DD) of the Colombo week containing `day`. */
function weekOf(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

export function dueCatalogueRows(f: LearnerFacts, plan: { introMonths?: number } = {}): DueRow[] {
  const out: DueRow[] = [];
  const today = colomboDate(f.now);
  const hour = Number(hourFmt.format(f.now));
  const days = practiceDays(f.sessions);
  const atReminderHour = hour === f.reminderHour;
  const starter = (f.tier ?? 'starter') === 'starter';

  // ── Getting started ──
  if (f.remindersOn && f.signupAt) {
    const age = f.now.getTime() - f.signupAt.getTime();
    const signupDay = colomboDate(f.signupAt);
    if (days.size === 0 && age >= FIRST_CALL_FROM_MS && age < FIRST_CALL_UNTIL_MS) out.push({ type: 'first_call_nudge', ctx: {}, key: 'first_call_nudge:once' });
    if (atReminderHour && !days.has(today)) {
      if (today === addDays(signupDay, 1) && days.has(signupDay)) out.push({ type: 'day2_nudge', ctx: {}, key: 'day2_nudge:once' });
      const calls = f.sessions.filter((s) => s.durationSeconds >= MIN_PRACTICE_SECONDS).length;
      if (today === addDays(signupDay, 2) && calls < 2) out.push({ type: 'day3_nudge', ctx: {}, key: 'day3_nudge:once' });
    }
  }

  // ── Habit and coming back ──
  const starterMinutes = f.allowanceMinutes && f.allowanceMinutes > 0 ? f.allowanceMinutes : STARTER_DAILY_MINUTES;
  if (f.remindersOn && starter) {
    const usedYesterday = minutesOn(f.sessions, addDays(today, -1)) >= starterMinutes;
    const readyNow = f.periodEnd
      ? f.now.getTime() >= f.periodEnd.getTime() && hour >= MINUTES_BACK_HOUR
      : hour === MINUTES_BACK_HOUR;
    if (readyNow && usedYesterday) {
      out.push({ type: 'minutes_back', ctx: { minutes: starterMinutes }, key: `minutes_back:${today}` });
    }
  }
  if (f.remindersOn) {
    if (atReminderHour && daysSinceLastPractice(days, today) === 7) {
      out.push({ type: 'week_away', ctx: {}, key: `week_away:${addDays(today, -7)}` });
    }
  }

  // ── Billing: always sent, at 10:00 ──
  if (hour === BILLING_HOUR) {
    if (!starter && f.planStatus === 'canceled' && f.periodEnd && colomboDate(f.periodEnd) === addDays(today, 2)) {
      out.push({ type: 'premium_ending', ctx: { endsAt: f.periodEnd.toISOString() }, key: `premium_ending:${colomboDate(f.periodEnd)}` });
    }
    const s = f.sub;
    if (
      s &&
      s.status === 'ACTIVE' &&
      s.nextBillingDate === addDays(today, 5) &&
      s.introCyclesRemaining === 0 &&
      plan.introMonths !== undefined &&
      plan.introMonths > 0 &&
      s.installmentsPaid === plan.introMonths
    ) {
      out.push({ type: 'intro_ending', ctx: { date: shortDate(s.nextBillingDate), chargeOn: s.nextBillingDate }, key: `intro_ending:${s.nextBillingDate}` });
    }
  }

  // ── Upgrade nudges: Starter only, with offers consent; the policy caps and back-off still apply ──
  if (starter && f.offersOn && atReminderHour) {
    const fullDays = [1, 2, 3, 4, 5].filter((n) => minutesOn(f.sessions, addDays(today, -n)) >= starterMinutes).length;
    if (fullDays >= 3) out.push({ type: 'upgrade_minutes', ctx: { minutes: starterMinutes }, key: `upgrade_minutes:${weekOf(today)}` });
    if (f.offerViewedAt && colomboDate(f.offerViewedAt) === addDays(today, -3)) {
      out.push({ type: 'upgrade_intro', ctx: {}, key: `upgrade_intro:${colomboDate(f.offerViewedAt)}` });
    }
  }
  return out;
}
