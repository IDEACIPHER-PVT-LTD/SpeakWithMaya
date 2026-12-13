import { createHash } from 'node:crypto';

/**
 * Notification send policy (pure). Decides whether one notification may go to one learner now.
 * Rules come from docs/plans/notifications-retention-plan.md, section 7.
 */

export type Category = 'transactional' | 'reminders' | 'progress' | 'offers';

export interface Prefs {
  reminders: boolean;
  progress: boolean;
  offers: boolean;
  offersConsentAt: string | null;
}

export interface LogEntry {
  type: string;
  category: Category;
  status: string;
  sentAt: Date;
  openedAt: Date | null;
}

export interface PolicyInput {
  now: Date;
  userId: string;
  type: string;
  category: Category;
  /** Same type is not sent again within this many hours. 0 = no cool-down. */
  cooldownHours: number;
  prefs: Prefs;
  killSwitch: boolean;
  /** This learner's log, last 14 days, newest first. */
  recent: LogEntry[];
  lastPracticeAt: Date | null;
}

export type Decision = { send: true; holdout: false } | { send: false; reason: string; holdout: boolean };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = 'Asia/Colombo';
const HOLDOUT_PERCENT = 10;
const WEEKLY_NON_TRANSACTIONAL_CAP = 5;
const DAILY_NON_TRANSACTIONAL_CAP = 2;
const QUIET_END_HOUR = 8;
const BACKOFF_SOFT = 5;
const BACKOFF_HARD = 10;
const WEEKLY_SUMMARY_TYPE = 'weekly_summary';
/** Messages an admin sends on purpose: nobody is held back from them. */
const NO_HOLDOUT_TYPES = new Set(['admin_custom']);

const hourFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Quiet hours: 21:00 to 08:00 Asia/Colombo, whatever the server's time zone. */
export function isQuietHours(now: Date): boolean {
  const hour = Number(hourFormat.format(now));
  return hour >= 21 || hour < 8;
}

/** The next 08:00 Asia/Colombo at or after `now` (Colombo is UTC+05:30 all year). */
export function quietHoursEnd(now: Date): Date {
  const today = dayFormat.format(now);
  const todayEnd = new Date(`${today}T0${QUIET_END_HOUR}:00:00+05:30`);
  return todayEnd.getTime() >= now.getTime() ? todayEnd : new Date(todayEnd.getTime() + DAY);
}

/** Stable 10% holdout per learner and notification type. */
export function inHoldout(userId: string, type: string): boolean {
  const digest = createHash('sha256').update(`${userId}:${type}`).digest();
  return digest.readUInt32BE(0) % 100 < HOLDOUT_PERCENT;
}

const colomboDay = (d: Date): string => dayFormat.format(d);

function skip(reason: string, holdout = false): Decision {
  return { send: false, reason, holdout };
}

export function decide(input: PolicyInput): Decision {
  const { now, category, type, prefs, recent } = input;
  if (category === 'transactional') return { send: true, holdout: false };
  if (input.killSwitch) return skip('kill_switch');

  const categoryOn = category === 'reminders' ? prefs.reminders : category === 'progress' ? prefs.progress : prefs.offers && !!prefs.offersConsentAt;
  if (!categoryOn) return skip('opted_out');

  if (isQuietHours(now)) return skip('quiet_hours');
  const sent = recent.filter((e) => e.status === 'sent');
  const nonTransactional = sent.filter((e) => e.category !== 'transactional');
  const ago = (e: LogEntry) => now.getTime() - e.sentAt.getTime();

  if (input.cooldownHours > 0 && sent.some((e) => e.type === type && ago(e) < input.cooldownHours * HOUR)) {
    return skip('cooldown');
  }

  const today = colomboDay(now);
  const sentToday = (c: Category) => sent.some((e) => e.category === c && colomboDay(e.sentAt) === today);
  if (nonTransactional.filter((e) => colomboDay(e.sentAt) === today).length >= DAILY_NON_TRANSACTIONAL_CAP) {
    return skip('daily_cap');
  }
  if (category === 'reminders' || category === 'progress') {
    if (sentToday(category)) return skip('daily_cap');
  } else if (sentToday('reminders')) {
    return skip('daily_cap');
  }

  if (category === 'offers') {
    const offers = sent.filter((e) => e.category === 'offers');
    if (offers.some((e) => ago(e) < 3 * DAY) || offers.filter((e) => ago(e) < 7 * DAY).length >= 2) {
      return skip('offer_cap');
    }
  }

  if (nonTransactional.filter((e) => ago(e) < 7 * DAY).length >= WEEKLY_NON_TRANSACTIONAL_CAP) {
    return skip('weekly_cap');
  }

  let unopened = 0;
  for (const e of nonTransactional) {
    if (e.openedAt) break;
    unopened++;
  }
  if (unopened >= BACKOFF_HARD && type !== WEEKLY_SUMMARY_TYPE) return skip('backoff');
  if (unopened >= BACKOFF_SOFT && unopened < BACKOFF_HARD && nonTransactional.some((e) => ago(e) < 48 * HOUR)) {
    return skip('backoff');
  }

  if (category === 'reminders' && input.lastPracticeAt && now.getTime() - input.lastPracticeAt.getTime() < 2 * HOUR) {
    return skip('recently_active');
  }

  // Last, so a holdout row means "would have been sent": the comparison group stays fair.
  if (!NO_HOLDOUT_TYPES.has(type) && inHoldout(input.userId, type)) return skip('holdout', true);

  return { send: true, holdout: false };
}
