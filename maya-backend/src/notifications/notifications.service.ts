import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { decide, type Category, type Prefs } from './notification-policy.js';
import { NOTIFICATION_STORE, type NotificationStore, type Platform, type PrefsRow } from './notification-store.js';
import { PUSH_SENDER, type PushMessage, type PushSender } from './senders/push-sender.js';

export const NOTIFICATIONS_CLOCK = Symbol('NOTIFICATIONS_CLOCK');

export type Preferences = Prefs & { reminderHour: number | null };
export type PreferencesPatch = Partial<{ reminders: boolean; progress: boolean; offers: boolean; reminderHour: number | null }>;

export interface OutgoingNotification {
  type: string;
  category: Category;
  /** Same type is not re-sent within this many hours (0 = none). */
  cooldownHours: number;
  message: PushMessage;
  /** Sends at most once per (learner, type, key), even across servers. Skips claim the key too. */
  dedupeKey?: string;
}

const DEFAULT_PREFS: PrefsRow = {
  reminders: true,
  progress: true,
  offers: false,
  reminderHour: null,
  offersConsentAt: null,
  offersConsentSource: null,
};
const LOG_WINDOW_MS = 14 * 24 * 3_600_000;
/** Skips that may clear up later the same day: logged without the dedupe key so a later run can send. */
const TRANSIENT_SKIPS = new Set(['recently_active', 'kill_switch']);

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    @Optional() @Inject(NOTIFICATIONS_CLOCK) private readonly clock: () => Date = () => new Date(),
  ) {}

  async registerDevice(userId: string, platform: Platform, token: string, appVersion?: string): Promise<void> {
    await this.store.upsertDevice(userId, platform, token, this.clock(), appVersion);
  }

  async unregisterDevice(userId: string, token: string): Promise<void> {
    await this.store.deleteDevice(userId, token);
  }

  async getPreferences(userId: string): Promise<Preferences> {
    return toPreferences((await this.store.getPrefs(userId)) ?? DEFAULT_PREFS);
  }

  /** `source` says where the change came from (e.g. 'settings', 'soft_ask'); stored with offers consent. */
  async updatePreferences(userId: string, patch: PreferencesPatch, source: string): Promise<Preferences> {
    const now = this.clock();
    const current = (await this.store.getPrefs(userId)) ?? DEFAULT_PREFS;
    const next: PrefsRow = { ...current };
    if (patch.reminders !== undefined) next.reminders = patch.reminders;
    if (patch.progress !== undefined) next.progress = patch.progress;
    if (patch.reminderHour !== undefined) next.reminderHour = patch.reminderHour;
    if (patch.offers !== undefined) {
      if (patch.offers && !current.offers) {
        next.offersConsentAt = now.toISOString();
        next.offersConsentSource = source;
      }
      next.offers = patch.offers;
    }
    await this.store.savePrefs(userId, next, now);
    return toPreferences(next);
  }

  async markEvent(userId: string, logId: string, event: 'opened' | 'clicked'): Promise<void> {
    await this.store.markLog(userId, logId, event, this.clock());
  }

  async setKillSwitch(on: boolean, by: string): Promise<void> {
    await this.store.setKillSwitch(on, by, this.clock());
    this.logger.warn(`Notifications kill switch ${on ? 'ON' : 'OFF'} (by ${by})`);
  }

  /** Runs the policy, sends to all of the learner's devices, removes dead tokens and logs the outcome. */
  async sendToUser(userId: string, n: OutgoingNotification): Promise<{ logId: string | null; status: string }> {
    const now = this.clock();
    const [prefsRow, killSwitch, recent, lastPracticeAt, tokens] = await Promise.all([
      this.store.getPrefs(userId),
      this.store.getKillSwitch(),
      this.store.recentLog(userId, new Date(now.getTime() - LOG_WINDOW_MS)),
      this.store.lastPracticeAt(userId),
      this.store.listTokens(userId),
    ]);
    const decision = decide({
      now,
      userId,
      type: n.type,
      category: n.category,
      cooldownHours: n.cooldownHours,
      prefs: toPreferences(prefsRow ?? DEFAULT_PREFS),
      killSwitch,
      recent,
      lastPracticeAt,
    });
    const base = { userId, type: n.type, category: n.category, sentAt: now, dedupeKey: n.dedupeKey ?? null };
    const duplicate = { logId: null, status: 'duplicate' };

    if (!decision.send) {
      const status = `skipped:${decision.reason}`;
      const dedupeKey = TRANSIENT_SKIPS.has(decision.reason) ? null : base.dedupeKey;
      const logId = await this.store.insertLog({ ...base, dedupeKey, status, deviceCount: 0, holdout: decision.holdout });
      return logId ? { logId, status } : duplicate;
    }
    if (tokens.length === 0) {
      const status = 'skipped:no_device';
      const logId = await this.store.insertLog({ ...base, status, deviceCount: 0, holdout: false });
      return logId ? { logId, status } : duplicate;
    }

    // Log first so the push can carry its log id (used for opened/clicked tracking), and so the
    // dedupe key is claimed before anything is sent.
    const logId = await this.store.insertLog({ ...base, status: 'sending', deviceCount: 0, holdout: false });
    if (!logId) return duplicate;
    let status = 'failed';
    let delivered = 0;
    try {
      const results = await this.sender.send(tokens, { ...n.message, data: { ...(n.message.data ?? {}), logId } });
      delivered = results.filter((r) => r.ok).length;
      status = delivered > 0 ? 'sent' : 'failed';
      const dead = results.filter((r) => r.dead).map((r) => r.token);
      if (dead.length) await this.store.deleteTokens(dead);
    } finally {
      // Nothing delivered (e.g. FCM down): free the key so the next run this hour retries.
      await this.store.finishLog(logId, status, delivered, status === 'failed' && !!n.dedupeKey);
    }
    return { logId, status };
  }
}

function toPreferences(row: PrefsRow): Preferences {
  return {
    reminders: row.reminders,
    progress: row.progress,
    offers: row.offers,
    offersConsentAt: row.offersConsentAt,
    reminderHour: row.reminderHour,
  };
}
