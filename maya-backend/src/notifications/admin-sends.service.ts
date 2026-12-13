import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  CUSTOM_TYPE,
  customKey,
  NOTIFICATION_ADMIN_STORE,
  type AdminSendRow,
  type Audience,
  type NotificationAdminStore,
  type SendKind,
  type SendTarget,
} from './notification-admin-store.js';
import { NOTIFICATION_STORE, type NotificationStore } from './notification-store.js';
import { NOTIFICATIONS_CLOCK, NotificationsService } from './notifications.service.js';
import type { Lang } from './messages.js';
import type { LanguageMode } from './notification-language.js';
import type { Text } from './notification-texts.js';

/** The languages a setting sends in: a message must have each of them. */
const NEEDS: Record<LanguageMode, Lang[]> = { si: ['si'], en: ['en'], country: ['si', 'en'] };
const LANG_NAME: Record<Lang, string> = { si: 'Sinhala', en: 'English' };

const DAY = 86_400_000;
/** A custom message lasts a week: its in-app item and push expire then, and learners still waiting are dropped. */
const CUSTOM_TTL_MS = 7 * DAY;
/** A learner claimed this long ago by a server that never finished is tried again (the send key stops a repeat). */
const STALE_CLAIM_MS = 10 * 60_000;
const DEFAULT_BATCH = 100;
const HISTORY = 20;
export const ADMIN_SENDS_BATCH = Symbol('ADMIN_SENDS_BATCH');

export interface CustomMessage {
  /** Sinhala and English text: the language setting says which are needed. */
  si: Text | null;
  en: Text | null;
  /** App path the message opens, e.g. /roadmap (null: no button). */
  link: string | null;
  kind: SendKind;
  audience: Audience;
}

export type SendHistoryItem = AdminSendRow & { pushed: number; opened: number; delivered: number; waiting: number; failed: number; expired: number };

export interface QueueRun {
  delivered: number;
  failed: number;
  expired: number;
  /** Notifications are paused: the queue waits and nothing is used up. */
  paused: boolean;
}

/**
 * Custom messages from Admin › Notifications: push and in-app, to a chosen group of learners.
 *
 * Sending only records the message and queues every learner (notification_admin_send_targets).
 * A worker on every server takes small batches from the queue, delivers, and marks each learner
 * done, so a restart or a crash loses nothing: the next run carries on. A learner left half-sent
 * is retried after 10 minutes; the send's own key stops a second push or in-app item. While
 * notifications are paused the queue waits. Learners still waiting after 7 days are dropped.
 *
 * Each learner gets an in-app item; the push follows the usual rules (preferences, quiet hours,
 * caps). 'news' follows the progress switch; 'offer' only pushes with offers allowed.
 */
@Injectable()
export class AdminSendsService {
  private readonly logger = new Logger(AdminSendsService.name);
  private draining: Promise<QueueRun> | null = null;

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    @Inject(NOTIFICATION_ADMIN_STORE) private readonly admin: NotificationAdminStore,
    private readonly notifications: NotificationsService,
    @Optional() @Inject(NOTIFICATIONS_CLOCK) private readonly clock: () => Date = () => new Date(),
    @Optional() @Inject(ADMIN_SENDS_BATCH) private readonly batch: number = DEFAULT_BATCH,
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

  /** Records the message and queues its learners; the worker delivers within seconds. */
  async send(m: CustomMessage, by: string): Promise<{ id: string; learners: number }> {
    const mode = await this.notifications.languageMode();
    const missing = NEEDS[mode].filter((l) => !m[l]);
    if (missing.length) {
      const names = missing.map((l) => LANG_NAME[l]).join(' and ');
      throw new BadRequestException(`Write the ${names} text: ${mode === 'country' ? 'learners get Sinhala or English by country' : `learners get ${names}`}.`);
    }
    const users = [...new Set(await this.audienceIds(m.audience))];
    const id = await this.admin.insertSend({ ...m, learners: users.length, createdAt: this.clock() }, by, users);
    return { id, learners: users.length };
  }

  async history(): Promise<SendHistoryItem[]> {
    const rows = await this.admin.listSends(HISTORY);
    const stats = await this.admin.sendStats(rows.map((r) => r.id));
    return rows.map((r) => {
      const s = stats.get(r.id) ?? { pushed: 0, opened: 0, waiting: 0, failed: 0, expired: 0 };
      return { ...r, ...s, delivered: Math.max(0, r.learners - s.waiting - s.failed - s.expired) };
    });
  }

  @Cron('*/10 * * * * *')
  async tick(): Promise<void> {
    try {
      const r = await this.processQueue();
      if (r.delivered || r.failed || r.expired) this.logger.log(`Custom messages: delivered ${r.delivered}, failed ${r.failed}, expired ${r.expired}`);
    } catch (e) {
      this.logger.error(`Custom message queue failed: ${(e as Error).message}`);
    }
  }

  /** Works through the queue until it is empty or notifications are paused. One run at a time per server. */
  processQueue(): Promise<QueueRun> {
    this.draining ??= this.drain().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  private async drain(): Promise<QueueRun> {
    const run: QueueRun = { delivered: 0, failed: 0, expired: 0, paused: false };
    await this.admin.releaseStaleTargets(new Date(this.clock().getTime() - STALE_CLAIM_MS));
    while (!run.paused) {
      if (await this.store.getKillSwitch()) {
        run.paused = true;
        break;
      }
      const now = this.clock();
      const claimed = await this.admin.claimTargets(now, this.batch);
      if (!claimed.length) break;
      const sends = new Map((await this.admin.sendsByIds([...new Set(claimed.map((c) => c.sendId))])).map((s) => [s.id, s]));
      for (const [sendId, users] of groupBySend(claimed)) {
        const send = sends.get(sendId);
        if (!send || now.getTime() - send.createdAt.getTime() >= CUSTOM_TTL_MS) {
          await this.admin.finishTargets(sendId, users, 'expired');
          run.expired += users.length;
          continue;
        }
        await this.deliver(send, users, run);
      }
    }
    return run;
  }

  private async deliver(send: AdminSendRow, users: string[], run: QueueRun): Promise<void> {
    const done: string[] = [];
    const failed: string[] = [];
    const back: string[] = [];
    const expiresAt = new Date(send.createdAt.getTime() + CUSTOM_TTL_MS);
    const langs = await this.notifications.languagesFor(users);
    for (const u of users) {
      if (run.paused) {
        back.push(u);
        continue;
      }
      try {
        // The learner's language, or the other one if the message was written without it.
        const lang = langs.get(u) ?? 'si';
        const text = (send[lang] ?? send[lang === 'si' ? 'en' : 'si'])!;
        const r = await this.notifications.notify(u, {
          type: CUSTOM_TYPE,
          lang,
          ctx: { title: text.title, body: text.body, link: send.link ?? undefined },
          push: {
            type: CUSTOM_TYPE,
            category: send.kind === 'offer' ? 'offers' : 'progress',
            cooldownHours: 0,
            message: { title: text.title, body: text.body, link: send.link ?? '/dashboard' },
            dedupeKey: customKey(send.id),
            expiresAt,
          },
        });
        // Paused in the middle of the batch: this learner and the rest wait for resume.
        if (r.push === 'skipped:kill_switch') {
          run.paused = true;
          back.push(u);
        } else {
          done.push(u);
        }
      } catch (e) {
        failed.push(u);
        this.logger.warn(`Custom message ${send.id} to ${u} failed: ${(e as Error).message}`);
      }
    }
    if (done.length) await this.admin.finishTargets(send.id, done, 'done');
    if (failed.length) await this.admin.finishTargets(send.id, failed, 'failed');
    if (back.length) await this.admin.finishTargets(send.id, back, 'pending');
    run.delivered += done.length;
    run.failed += failed.length;
  }
}

function groupBySend(targets: SendTarget[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const t of targets) out.set(t.sendId, [...(out.get(t.sendId) ?? []), t.userId]);
  return out;
}
