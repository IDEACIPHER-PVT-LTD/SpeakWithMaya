import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { computeXpByUser, levelForXp } from '../common/xp-calculator.js';
import { PlanCatalogService } from '../billing/plan-catalog.service.js';
import type { CatalogueCtx, CatalogueType } from './catalogue.js';
import { InboxService } from './inbox.service.js';
import { NOTIFICATION_STORE, OFFER_VIEWED_TYPE, type NotificationStore } from './notification-store.js';
import { NOTIFICATIONS_CLOCK, NotificationsService } from './notifications.service.js';
import { colomboDate, practiceDays, streakEndingYesterday } from './practice.js';

/** Streak lengths that get a message (approved doc, "Streak milestone"). */
export const STREAK_MILESTONES = new Set([3, 7, 14, 30, 50, 100]);
const DEFAULT_GOAL_MINUTES = 5;
const HINTS_LOW_AT = 5;
const ANNOUNCE_ACTIVE_DAYS = 14;
/** Items that stop making sense the moment a learner pays for Premium. */
const RESOLVED_ON_PREMIUM: CatalogueType[] = ['payment_failed', 'level2_preview', 'out_of_hints', 'upgrade_minutes', 'upgrade_intro', 'back_on_starter', 'premium_ending'];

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

  /** A Premium charge failed. `episode` names this failure (subscription and period), so retries add nothing. */
  async paymentFailed(userId: string, episode: string): Promise<void> {
    await this.safely('paymentFailed', async () => {
      await this.notifications.notifyCatalogue(userId, 'payment_failed', {}, { key: `payment_failed:${episode}` });
    });
  }

  /**
   * A Premium payment went through: the payment item leaves Home and every waiting upgrade item
   * goes (never nudge a Premium learner). A learner who was not Premium gets the welcome card.
   */
  async premiumPaid(userId: string, wasPremium: boolean): Promise<void> {
    await this.safely('premiumPaid', async () => {
      for (const t of RESOLVED_ON_PREMIUM) await this.inbox.resolve(userId, `maya-${t}`);
      if (!wasPremium) {
        await this.notifications.notifyCatalogue(userId, 'welcome_premium', {}, { key: `welcome_premium:${colomboDate(this.clock())}` });
      }
    });
  }

  /** Premium (or a trial) ended and the learner is on Starter again. */
  async backOnStarter(userId: string): Promise<void> {
    await this.safely('backOnStarter', async () => {
      await this.notifications.notifyCatalogue(userId, 'back_on_starter', {}, { key: `back_on_starter:${colomboDate(this.clock())}` });
    });
  }

  /** Planned downtime: an urgent item (and push) for learners active today; it leaves when the window ends. Returns how many learners. */
  async maintenanceNotice(n: { title: string; body: string; startsAt: string; endsAt: string }): Promise<number> {
    const since = new Date(Date.parse(`${colomboDate(this.clock())}T00:00:00+05:30`));
    return this.toAudience(since, 'maintenance', { title: n.title, body: n.body, endsAt: n.endsAt }, `maintenance:${n.startsAt}`);
  }

  /** New conversations: a For-you item (and push) for learners active in the last 14 days. Returns how many learners. */
  async announce(a: { title: string; body: string }): Promise<number> {
    const since = new Date(this.clock().getTime() - ANNOUNCE_ACTIVE_DAYS * 86_400_000);
    const id = createHash('sha1').update(`${a.title}\n${a.body}`).digest('hex').slice(0, 12);
    return this.toAudience(since, 'new_conversations', { title: a.title, body: a.body }, `announce:${id}`);
  }

  private async toAudience(since: Date, type: CatalogueType, ctx: CatalogueCtx, key: string): Promise<number> {
    const users = await this.store.activeUserIds(since);
    for (const u of users) await this.safely(type, async () => void (await this.notifications.notifyCatalogue(u, type, ctx, { key })));
    return users.length;
  }

  /** The learner opened the intro offer: logged once a day, so the scheduler can follow up 3 days later. */
  async offerViewed(userId: string): Promise<void> {
    await this.safely('offerViewed', async () => {
      const now = this.clock();
      await this.store.insertLog({
        userId,
        type: OFFER_VIEWED_TYPE,
        category: 'offers',
        channel: 'in_app',
        status: 'in_app',
        deviceCount: 0,
        holdout: false,
        sentAt: now,
        dedupeKey: `offer_viewed:${colomboDate(now)}`,
      });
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
