import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { CUSTOM_TYPE, customKey, NOTIFICATION_ADMIN_STORE, type AdminSendRow, type Audience, type NotificationAdminStore, type SendKind } from './notification-admin-store.js';
import { NOTIFICATION_STORE, type NotificationStore } from './notification-store.js';
import { NOTIFICATIONS_CLOCK, NotificationsService } from './notifications.service.js';

const DAY = 86_400_000;
/** The in-app item and push of a custom message last a week. */
const CUSTOM_TTL_MS = 7 * DAY;
const HISTORY = 20;

export interface CustomMessage {
  title: string;
  body: string;
  /** App path the message opens, e.g. /roadmap (null: no button). */
  link: string | null;
  kind: SendKind;
  audience: Audience;
}

export type SendHistoryItem = AdminSendRow & { pushed: number; opened: number };

/**
 * Custom messages from Admin › Notifications: push and in-app, to a chosen group of learners.
 * Each learner gets an in-app item; the push follows the usual rules (preferences, quiet hours,
 * caps, kill switch). 'news' follows the progress switch; 'offer' only pushes with offers allowed.
 */
@Injectable()
export class AdminSendsService {
  private readonly logger = new Logger(AdminSendsService.name);
  private running: Promise<void> = Promise.resolve();

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    @Inject(NOTIFICATION_ADMIN_STORE) private readonly admin: NotificationAdminStore,
    private readonly notifications: NotificationsService,
    @Optional() @Inject(NOTIFICATIONS_CLOCK) private readonly clock: () => Date = () => new Date(),
  ) {}

  async audienceIds(a: Audience): Promise<string[]> {
    if (a.kind === 'user') return [a.userId];
    if (a.kind === 'all') return this.admin.learnerIds({ plan: a.plan });
    const since = new Date(this.clock().getTime() - a.days * DAY);
    const active = new Set(await this.store.activeUserIds(since));
    if (a.kind === 'active') return (await this.admin.learnerIds({ plan: a.plan })).filter((u) => active.has(u));
    // Away: signed up before the window and no chat in it (a learner who joined yesterday isn't "away").
    return (await this.admin.learnerIds({ plan: a.plan, signedUpBefore: since })).filter((u) => !active.has(u));
  }

  learnerByPhone(phone: string): Promise<string | null> {
    return this.admin.userIdByPhone(phone);
  }

  /** Records the message and returns at once; learners are reached in the background. */
  async send(m: CustomMessage, by: string): Promise<{ id: string; learners: number }> {
    const now = this.clock();
    const users = await this.audienceIds(m.audience);
    const id = await this.admin.insertSend({ ...m, learners: users.length, createdAt: now }, by);
    this.running = this.running.then(() => this.deliver(id, m, users, now));
    return { id, learners: users.length };
  }

  /** Resolves when every send started so far has finished (tests, shutdown). */
  idle(): Promise<void> {
    return this.running;
  }

  async history(): Promise<SendHistoryItem[]> {
    const rows = await this.admin.listSends(HISTORY);
    const stats = await this.admin.sendStats(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, pushed: stats.get(r.id)?.pushed ?? 0, opened: stats.get(r.id)?.opened ?? 0 }));
  }

  private async deliver(id: string, m: CustomMessage, users: string[], now: Date): Promise<void> {
    const expiresAt = new Date(now.getTime() + CUSTOM_TTL_MS);
    let failed = 0;
    for (const u of users) {
      try {
        await this.notifications.notify(u, {
          type: CUSTOM_TYPE,
          ctx: { title: m.title, body: m.body, link: m.link ?? undefined },
          push: {
            type: CUSTOM_TYPE,
            category: m.kind === 'offer' ? 'offers' : 'progress',
            cooldownHours: 0,
            message: { title: m.title, body: m.body, link: m.link ?? '/dashboard' },
            dedupeKey: customKey(id),
            expiresAt,
          },
        });
      } catch (e) {
        failed++;
        this.logger.warn(`Custom message ${id} to ${u} failed: ${(e as Error).message}`);
      }
    }
    this.logger.log(`Custom message ${id}: ${users.length} learners, ${failed} failed`);
  }
}
