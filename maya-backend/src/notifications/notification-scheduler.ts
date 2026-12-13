import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  NUDGE_COOLDOWN_HOURS,
  WEEKLY_COOLDOWN_HOURS,
  expiryFor,
  languageOf,
  nudgeMessage,
  weeklySummaryMessage,
} from './messages.js';
import { NOTIFICATION_STORE, type NotificationStore } from './notification-store.js';
import { NotificationsService, type OutgoingNotification } from './notifications.service.js';
import { InboxService } from './inbox.service.js';
import type { InAppType, WeekStats } from './in-app-messages.js';
import { computeXpByUser } from '../common/xp-calculator.js';
import {
  FIRST_REMINDER_HOUR,
  LAST_REMINDER_HOUR,
  chooseDailyNudge,
  colomboDate,
  daysSinceLastPractice,
  practiceDays,
  reminderHourOf,
  streakEndingYesterday,
  usualPracticeHour,
  type PracticeSession,
} from './practice.js';

export interface RunReport {
  /** Notifications chosen for this run (before the policy and dedupe). */
  due: number;
  sent: number;
  skipped: number;
  duplicate: number;
  failed: number;
  /** Shown in the app instead of a push (the learner had the app open). */
  inApp: number;
  /** Inbox items older than 30 days deleted by this run. */
  purged: number;
  /** Filled only in dry runs. */
  planned: { userId: string; type: string }[];
}

export const WEEKLY_SUMMARY_HOUR = 18;
/** Streak at risk goes out at 20:00 Colombo, the last hour before quiet hours. */
export const STREAK_RISK_HOUR = 20;
/** A 'sending' row older than this was left by a crash: it is marked failed and retried. */
const STALE_SENDING_MS = 10 * 60_000;

const BATCH = 200;
const HISTORY_DAYS = 14;

const colomboParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Colombo',
  hour: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});

function colomboClock(now: Date): { hour: number; sunday: boolean } {
  const parts = colomboParts.formatToParts(now);
  return {
    hour: Number(parts.find((p) => p.type === 'hour')?.value),
    sunday: parts.find((p) => p.type === 'weekday')?.value === 'Sun',
  };
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Every 15 minutes, Asia/Colombo: the daily nudge (reminder or 3-day win-back at the learner's
 * picked hour, else their usual practice hour; streak at risk at 20:00), the weekly summary on
 * Sunday at 18:00, and at 08:00 the messages held overnight. Each learner gets the wording in
 * their language, with numbers from their own sessions.
 * Everything goes through NotificationsService.notify: an inbox item always, and a push only when
 * the learner is not in the app, where quiet hours, caps, holdout, back-off, consent and the kill
 * switch apply. A dedupe key per day makes each send happen once, however many runs there are.
 * Learners are those with a push device plus those who practised in the last 14 days (in-app
 * reaches learners without a device). Each run also deletes inbox items older than 30 days.
 */
@Injectable()
export class NotificationScheduler {
  private readonly logger = new Logger(NotificationScheduler.name);
  private running = false;

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    private readonly inbox: InboxService,
  ) {}

  @Cron('0 */15 * * * *')
  async tick(): Promise<void> {
    if (this.config.get<string>('NOTIFICATIONS_SCHEDULER') !== 'on') return;
    if (this.running) return; // the previous run is still going
    this.running = true;
    try {
      const r = await this.runDue(new Date());
      if (r.due || r.purged) this.logger.log(`Scheduler: due ${r.due}, sent ${r.sent}, in-app ${r.inApp}, skipped ${r.skipped}, duplicate ${r.duplicate}, failed ${r.failed}, purged ${r.purged}`);
    } catch (e) {
      this.logger.error(`Scheduler run failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async runDue(now: Date, opts: { dryRun?: boolean } = {}): Promise<RunReport> {
    const report: RunReport = { due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, inApp: 0, purged: 0, planned: [] };
    const today = colomboDate(now);
    const { hour, sunday } = colomboClock(now);
    if (!opts.dryRun) {
      try {
        const freed = await this.store.releaseStaleSending(new Date(now.getTime() - STALE_SENDING_MS));
        if (freed) this.logger.warn(`Scheduler: ${freed} send(s) left as 'sending' marked failed; will retry`);
      } catch (e) {
        this.logger.warn(`Scheduler: could not release stale sends: ${(e as Error).message}`);
      }
      try {
        report.purged = await this.inbox.purge(now);
      } catch (e) {
        this.logger.warn(`Scheduler: could not purge old inbox items: ${(e as Error).message}`);
      }
    }
    if (hour >= FIRST_REMINDER_HOUR && hour <= LAST_REMINDER_HOUR) {
      await this.nudgesAndWeekly(now, today, hour, sunday && hour === WEEKLY_SUMMARY_HOUR, report, opts.dryRun === true);
    }
    if (!opts.dryRun) {
      try {
        const held = await this.notifications.sendDueDeferred(now);
        report.due += held.sent + held.skipped + held.expired + held.failed;
        report.sent += held.sent;
        report.skipped += held.skipped + held.expired;
        report.failed += held.failed;
      } catch (e) {
        this.logger.warn(`Scheduler: could not send held messages: ${(e as Error).message}`);
      }
    }
    return report;
  }

  private async nudgesAndWeekly(
    now: Date,
    today: string,
    hour: number,
    weeklyHour: boolean,
    report: RunReport,
    dryRun: boolean,
  ): Promise<void> {
    const since = new Date(Date.parse(`${addDays(today, -HISTORY_DAYS)}T00:00:00+05:30`));
    const weekStart = new Date(Date.parse(`${addDays(today, -6)}T00:00:00+05:30`));
    const userIds = [...new Set([...(await this.store.listPushUserIds()), ...(await this.store.activeUserIds(since))])];

    for (let i = 0; i < userIds.length; i += BATCH) {
      const batch = userIds.slice(i, i + BATCH);
      // Whether a nudge is due depends on the learner's sessions (usual hour, streak), so the
      // whole batch is loaded; three queries per 200 learners.
      const [prefs, sessions, languages, xpRows] = await Promise.all([
        this.store.getPrefsMany(batch),
        this.store.practiceSessions(batch, since),
        this.store.nativeLanguages(batch),
        weeklyHour ? this.store.xpRows(batch, weekStart) : null,
      ]);
      // The week's XP, by the same rules as the leaderboard and the level badge.
      const weekXp = xpRows ? computeXpByUser(xpRows, weekStart.getTime()).period : new Map<string, number>();

      for (const u of batch) {
        const p = prefs.get(u);
        const list = sessions.get(u) ?? [];
        const lang = languageOf(languages.get(u));
        const outgoing: { n: OutgoingNotification; type: InAppType; ctx: { streak: number; daysAway: number; week?: WeekStats } }[] = [];
        if (p?.reminders ?? true) {
          const days = practiceDays(list);
          const type = chooseDailyNudge(days, today);
          const dueHour = type === 'streak_risk' ? STREAK_RISK_HOUR : reminderHourOf(p?.reminderHour, usualPracticeHour(list));
          if (type && hour === dueHour) {
            const ctx = { streak: streakEndingYesterday(days, today), daysAway: daysSinceLastPractice(days, today) ?? 0 };
            outgoing.push({
              type,
              ctx,
              n: {
                type,
                category: 'reminders',
                cooldownHours: NUDGE_COOLDOWN_HOURS,
                message: nudgeMessage(type, ctx, lang),
                dedupeKey: `${type}:${today}`,
                expiresAt: expiryFor(type, now),
              },
            });
          }
        }
        if (weeklyHour && (p?.progress ?? true)) {
          const week = lastSevenDays(list, today);
          outgoing.push({
            type: 'weekly_report',
            ctx: { streak: 0, daysAway: 0, week: { ...week, xp: weekXp.get(u) ?? 0 } },
            n: {
              type: 'weekly_summary',
              category: 'progress',
              cooldownHours: WEEKLY_COOLDOWN_HOURS,
              message: weeklySummaryMessage(week, lang),
              dedupeKey: `weekly_summary:${today}`,
              expiresAt: expiryFor('weekly_summary', now),
            },
          });
        }
        for (const o of outgoing) await this.deliver(u, o.type, o.ctx, o.n, report, dryRun);
      }
    }
  }

  private async deliver(
    userId: string,
    type: InAppType,
    ctx: { streak: number; daysAway: number; week?: WeekStats },
    n: OutgoingNotification,
    report: RunReport,
    dryRun: boolean,
  ): Promise<void> {
    report.due++;
    if (dryRun) {
      report.planned.push({ userId, type: n.type });
      return;
    }
    try {
      const { push: status } = await this.notifications.notify(userId, { type, ctx, push: n });
      if (status === 'sent') report.sent++;
      else if (status === 'in_app') report.inApp++;
      else if (status === 'duplicate') report.duplicate++;
      else if (status.startsWith('skipped:') || status === 'deferred') report.skipped++;
      else report.failed++;
    } catch (e) {
      report.failed++;
      this.logger.warn(`Scheduler: ${n.type} for ${userId} failed: ${(e as Error).message}`);
    }
  }
}

/** Minutes, practice days and the practised dates over the 7 Colombo days ending today. */
function lastSevenDays(sessions: PracticeSession[], today: string): Omit<WeekStats, 'xp'> {
  const first = addDays(today, -6);
  const inWeek = sessions.filter((s) => {
    const d = colomboDate(s.startTime);
    return d >= first && d <= today;
  });
  const days = [...practiceDays(inWeek)].sort();
  return {
    minutes: Math.floor(inWeek.reduce((sum, s) => sum + s.durationSeconds, 0) / 60),
    days: days.length,
    practisedDays: days,
    from: first,
    to: today,
  };
}
