import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { computeXpByUser, levelForXp } from '../common/xp-calculator.js';
import { PlanCatalogService } from '../billing/plan-catalog.service.js';
import type { CatalogueCtx, CatalogueType } from './catalogue.js';
import { InboxService } from './inbox.service.js';
import { NOTIFICATION_STORE, type NotificationStore } from './notification-store.js';
import { NOTIFICATIONS_CLOCK, NotificationsService } from './notifications.service.js';
import { colomboDate, practiceDays, streakEndingYesterday } from './practice.js';

/** Streak lengths that get a message (approved doc, "Streak milestone"). */
export const STREAK_MILESTONES = new Set([3, 7, 14, 30, 50, 100]);
const DEFAULT_GOAL_MINUTES = 5;
const HINTS_LOW_AT = 5;

/** Monday (YYYY-MM-DD, Asia/Colombo) of the week that contains `now`. */
function colomboWeek(now: Date): string {
  const day = colomboDate(now);
  const t = Date.parse(`${day}T00:00:00Z`);
  const offset = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - offset * 86_400_000).toISOString().slice(0, 10);
}
/** Slack added to the call length when finding where the call started. */
const CALL_START_SLACK_MS = 2 * 60_000;

/**
 * Turns things that happen in the app (a call finished, a level completed, a hint used, a payment
 * result, an admin action) into catalogue messages. Every message has a dedupe key, so a trigger
 * that fires twice (HTTP finish plus socket auto-finalize, webhook retries) sends once.
 * Callers use it fire-and-forget: every public method catches its own errors and never throws.
 */
@Injectable()
export class NotificationTriggers {
  private readonly logger = new Logger(NotificationTriggers.name);

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    private readonly notifications: NotificationsService,
    private readonly inbox: InboxService,
    @Optional() @Inject(NOTIFICATIONS_CLOCK) private readonly clock: () => Date = () => new Date(),
    /** Prices and hint counts shown in messages come only from the plan catalogue. */
    @Optional() private readonly plans?: PlanCatalogService,
  ) {}

  /**
   * After a call: first call done, daily goal done, streak milestone, XP level up. At most one
   * toast per call (the most important); the others still land in the bell.
   */
  async callFinished(userId: string, durationSeconds: number): Promise<void> {
    await this.safely('callFinished', async () => {
      const now = this.clock();
      const today = colomboDate(now);
      const [sessionsMap, goals, xp] = await Promise.all([
        this.store.practiceSessions([userId], new Date(0)),
        this.store.dailyGoals([userId]),
        this.store.xpRows([userId], new Date(0)),
      ]);
      const sessions = sessionsMap.get(userId) ?? [];
      const days = practiceDays(sessions);
      const due: { type: CatalogueType; ctx: CatalogueCtx; key: string }[] = [];

      if (days.has(today)) {
        const streak = streakEndingYesterday(days, today) + 1;
        if (STREAK_MILESTONES.has(streak)) due.push({ type: 'streak_milestone', ctx: { streak }, key: `${streak}:${today}` });
      }
      const callStart = now.getTime() - durationSeconds * 1000 - CALL_START_SLACK_MS;
      const { allTime, period } = computeXpByUser(xp, callStart, userId);
      const total = allTime.get(userId) ?? 0;
      const level = levelForXp(total);
      if (level > levelForXp(total - (period.get(userId) ?? 0))) due.push({ type: 'xp_level_up', ctx: { level }, key: String(level) });
      if (sessions.length === 1) due.push({ type: 'first_call_done', ctx: {}, key: 'once' });
      const goalMinutes = goals.get(userId) ?? DEFAULT_GOAL_MINUTES;
      const todayMinutes = sessions.filter((s) => colomboDate(s.startTime) === today).reduce((m, s) => m + s.durationSeconds, 0) / 60;
      if (todayMinutes >= goalMinutes) due.push({ type: 'daily_goal_done', ctx: { goalMinutes }, key: today });

      let toastShown = false;
      for (const d of due) {
        const r = await this.notifications.notifyCatalogue(userId, d.type, d.ctx, {
          key: `${d.type}:${d.key}`,
          surface: toastShown ? 'bell' : undefined,
        });
        if (r.inboxId) toastShown = true;
      }
    });
  }

  /** A roadmap level passed for the first time; after Level 1, Starter learners also see the Level 2 preview. */
  async levelCompleted(userId: string, level: number, nextLevelTitle: string | null): Promise<void> {
    await this.safely('levelCompleted', async () => {
      const ctx = { level, nextLevelTitle: nextLevelTitle ?? undefined };
      await this.notifications.notifyCatalogue(userId, 'level_complete', ctx, { key: `level_complete:${level}` });
      if (level === 1 && (await this.store.planTier(userId)) === 'starter') {
        await this.notifications.notifyCatalogue(userId, 'level2_preview', ctx, { key: 'level2_preview:once' });
      }
    });
  }

  /** After a hint is spent: `remaining` is monthly plus bought hints left. 1 to 5 left → hints low, once a week. */
  async hintSpent(userId: string, remaining: number): Promise<void> {
    if (remaining <= 0 || remaining > HINTS_LOW_AT) return;
    await this.safely('hintSpent', async () => {
      await this.notifications.notifyCatalogue(userId, 'hints_low', { hintsLeft: remaining }, { key: `hints_low:${colomboWeek(this.clock())}` });
    });
  }

  /** A hint refused in a call. Starter learners get the Premium hints nudge, once a day. */
  async hintRefused(userId: string, starter: boolean): Promise<void> {
    if (!starter) return;
    await this.safely('hintRefused', async () => {
      const cfg = await this.plans?.getPremiumConfig();
      if (!cfg) return; // no number to show
      await this.notifications.notifyCatalogue(userId, 'out_of_hints', { hintsPerMonth: cfg.hintsPerPeriod }, { key: `out_of_hints:${colomboDate(this.clock())}` });
    });
  }

  private async safely(what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (e) {
      this.logger.warn(`Notification trigger ${what} failed: ${(e as Error).message}`);
    }
  }
}
