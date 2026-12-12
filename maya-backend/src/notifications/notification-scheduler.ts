import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { NUDGE_COOLDOWN_HOURS, WEEKLY_COOLDOWN_HOURS, nudgeMessage, weeklySummaryMessage } from './messages.js';
import { NOTIFICATION_STORE, type NotificationStore } from './notification-store.js';
import { NotificationsService, type OutgoingNotification } from './notifications.service.js';
import { chooseDailyNudge, colomboDate, practiceDays, streakEndingYesterday, type PracticeSession } from './practice.js';

export interface RunReport {
  /** Notifications chosen for this run (before the policy and dedupe). */
  due: number;
  sent: number;
  skipped: number;
  duplicate: number;
  failed: number;
  /** Filled only in dry runs. */
  planned: { userId: string; type: string }[];
}

/** Reminder hour (Colombo) for learners who never picked one; the app shows 6 PM too. */
export const DEFAULT_REMINDER_HOUR = 18;
export const WEEKLY_SUMMARY_HOUR = 18;
/** Reminder hours allowed outside quiet hours (21:00–08:00); anything else uses the default. */
const FIRST_REMINDER_HOUR = 8;
const LAST_REMINDER_HOUR = 20;
/** A 'sending' row older than this was left by a crash: it is marked failed and retried. */
const STALE_SENDING_MS = 10 * 60_000;

function reminderHourOf(saved: number | null | undefined): number {
  return saved != null && saved >= FIRST_REMINDER_HOUR && saved <= LAST_REMINDER_HOUR ? saved : DEFAULT_REMINDER_HOUR;
}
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
 * Every 15 minutes: the daily nudge (reminder, streak at risk or 3-day win-back) at each
 * learner's reminder hour, and the weekly summary on Sunday at 18:00, all Asia/Colombo.
 * Everything goes through NotificationsService.sendToUser, so quiet hours, caps, holdout,
 * back-off, consent and the kill switch apply. A dedupe key per day makes each send happen
 * once, however many runs or servers there are.
 */
@Injectable()
export class NotificationScheduler {
  private readonly logger = new Logger(NotificationScheduler.name);
  private running = false;

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 */15 * * * *')
  async tick(): Promise<void> {
    if (this.config.get<string>('NOTIFICATIONS_SCHEDULER') !== 'on') return;
    if (this.running) return; // the previous run is still going
    this.running = true;
    try {
      const r = await this.runDue(new Date());
      if (r.due) this.logger.log(`Scheduler: due ${r.due}, sent ${r.sent}, skipped ${r.skipped}, duplicate ${r.duplicate}, failed ${r.failed}`);
    } catch (e) {
      this.logger.error(`Scheduler run failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async runDue(now: Date, opts: { dryRun?: boolean } = {}): Promise<RunReport> {
    const report: RunReport = { due: 0, sent: 0, skipped: 0, duplicate: 0, failed: 0, planned: [] };
    const today = colomboDate(now);
    const { hour, sunday } = colomboClock(now);
    const weeklyHour = sunday && hour === WEEKLY_SUMMARY_HOUR;
    if (!opts.dryRun) {
      try {
        const freed = await this.store.releaseStaleSending(new Date(now.getTime() - STALE_SENDING_MS));
        if (freed) this.logger.warn(`Scheduler: ${freed} send(s) left as 'sending' marked failed; will retry`);
      } catch (e) {
        this.logger.warn(`Scheduler: could not release stale sends: ${(e as Error).message}`);
      }
    }
    const userIds = await this.store.listPushUserIds();

    for (let i = 0; i < userIds.length; i += BATCH) {
      const batch = userIds.slice(i, i + BATCH);
      const prefs = await this.store.getPrefsMany(batch);
      const nudgeDue = new Set<string>();
      const weeklyDue = new Set<string>();
      for (const u of batch) {
        const p = prefs.get(u);
        if ((p?.reminders ?? true) && hour === reminderHourOf(p?.reminderHour)) nudgeDue.add(u);
        if (weeklyHour && (p?.progress ?? true)) weeklyDue.add(u);
      }
      const due = batch.filter((u) => nudgeDue.has(u) || weeklyDue.has(u));
      if (!due.length) continue;

      const since = new Date(Date.parse(`${addDays(today, -HISTORY_DAYS)}T00:00:00+05:30`));
      const [sessions, goals] = await Promise.all([this.store.practiceSessions(due, since), this.store.dailyGoals(due)]);

      for (const u of due) {
        const list = sessions.get(u) ?? [];
        const outgoing: OutgoingNotification[] = [];
        if (nudgeDue.has(u)) {
          const days = practiceDays(list);
          const type = chooseDailyNudge(days, today);
          if (type) {
            outgoing.push({
              type,
              category: 'reminders',
              cooldownHours: NUDGE_COOLDOWN_HOURS,
              message: nudgeMessage(type, { dailyGoal: goals.get(u) ?? 0, streak: streakEndingYesterday(days, today) }),
              dedupeKey: `${type}:${today}`,
            });
          }
        }
        if (weeklyDue.has(u)) {
          outgoing.push({
            type: 'weekly_summary',
            category: 'progress',
            cooldownHours: WEEKLY_COOLDOWN_HOURS,
            message: weeklySummaryMessage(lastSevenDays(list, today)),
            dedupeKey: `weekly_summary:${today}`,
          });
        }
        for (const n of outgoing) await this.deliver(u, n, report, opts.dryRun === true);
      }
    }
    return report;
  }

  private async deliver(userId: string, n: OutgoingNotification, report: RunReport, dryRun: boolean): Promise<void> {
    report.due++;
    if (dryRun) {
      report.planned.push({ userId, type: n.type });
      return;
    }
    try {
      const { status } = await this.notifications.sendToUser(userId, n);
      if (status === 'sent') report.sent++;
      else if (status === 'duplicate') report.duplicate++;
      else if (status.startsWith('skipped:')) report.skipped++;
      else report.failed++;
    } catch (e) {
      report.failed++;
      this.logger.warn(`Scheduler: ${n.type} for ${userId} failed: ${(e as Error).message}`);
    }
  }
}

/** Minutes and practice days over the 7 Colombo days ending today. */
function lastSevenDays(sessions: PracticeSession[], today: string): { minutes: number; days: number } {
  const first = addDays(today, -6);
  const inWeek = sessions.filter((s) => {
    const d = colomboDate(s.startTime);
    return d >= first && d <= today;
  });
  return {
    minutes: inWeek.reduce((sum, s) => sum + s.durationSeconds, 0) / 60,
    days: practiceDays(inWeek).size,
  };
}
