import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { decide, quietHoursEnd, type Category, type Prefs } from './notification-policy.js';
import { NOTIFICATION_STORE, type NotificationStore, type Platform, type PrefsRow } from './notification-store.js';
import { PUSH_SENDER, type PushMessage, type PushSender } from './senders/push-sender.js';
import { EventsService } from '../realtime/events.service.js';
import { InboxService } from './inbox.service.js';
import { inAppMessage, type InAppType, type WeekStats } from './in-app-messages.js';
import { expiryFor, type Lang } from './messages.js';
import { NotificationTextsService } from './notification-texts.service.js';
import { applyTextOverride, textKeyFor, textVars } from './notification-texts.js';
import { catalogueEntry, isCatalogueType, type CatalogueCtx, type CatalogueType } from './catalogue.js';
import type { Surface } from './inbox-store.js';
import { LANGUAGE_MODES, languageFor, type LanguageMode } from './notification-language.js';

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
  /** After this the message is not sent (held or not) and devices drop it (see expiryFor). */
  expiresAt: Date;
}

export interface NotifyInput {
  type: InAppType;
  ctx: { streak?: number; daysAway?: number; week?: WeekStats; link?: string } & CatalogueCtx;
  /** The language the push was written in (reminders and the weekly report); catalogue pushes are Sinhala. */
  lang?: Lang;
  /** The push sent when the learner is not in the app (null: in-app only). */
  push: OutgoingNotification | null;
  /** Dedupe key for an in-app-only message (with a push, the push's key is used). */
  dedupeKey?: string;
  /** Shows the item somewhere else than its type's surface (e.g. a second toast after one call goes to the bell). */
  surface?: Surface;
}

/** Category of Part A in-app types that may come without a push. */
const IN_APP_CATEGORY: Record<Exclude<InAppType, CatalogueType>, Category> = {
  daily_reminder: 'reminders',
  streak_risk: 'reminders',
  winback_3d: 'reminders',
  weekly_report: 'progress',
  admin_test: 'transactional',
  admin_custom: 'progress',
};

export interface DeferredRunReport {
  sent: number;
  skipped: number;
  expired: number;
  failed: number;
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
/** Held rows sent per scheduler run. */
const DEFERRED_BATCH = 200;
/** FCM keeps a message at most 28 days (docs/facts.md, "Push expiry and replace"); at least a minute. */
const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 2_419_200;
/** The after-call Premium offer pauses for this long after this many dismissals in a row. */
const OFFER_TYPE = 'premium_offer';
const OFFER_DISMISSALS_TO_PAUSE = 3;
const OFFER_PAUSE_MS = 14 * 24 * 3_600_000;
/** Offers read back to find the current run of dismissals (rows are only logged while not paused). */
const OFFER_HISTORY = 30;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(NOTIFICATION_STORE) private readonly store: NotificationStore,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    private readonly inbox: InboxService,
    private readonly events: EventsService,
    @Optional() @Inject(NOTIFICATIONS_CLOCK) private readonly clock: () => Date = () => new Date(),
    /** Admin-edited texts (Admin › Notifications); without it the code text is always used. */
    @Optional() private readonly texts?: NotificationTextsService,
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

  async markEvent(userId: string, logId: string, event: 'opened' | 'clicked' | 'dismissed'): Promise<void> {
    await this.store.markLog(userId, logId, event, this.clock());
    if (event === 'opened' || event === 'clicked') await this.inbox.readByLog(userId, logId);
  }

  /**
   * Sends one message the right way: always an inbox item (bell, Home or toast), plus a push only
   * when the learner has no open socket. In the app, an 'in_app' log row is written instead,
   * carrying the push's dedupe key so a later run does not repeat it. The push's own rules
   * (quiet hours, caps, holdout, preferences) decide the push only; the item is always kept.
   */
  async notify(userId: string, input: NotifyInput): Promise<{ inboxId: string | null; push: string }> {
    const now = this.clock();
    const lang = input.lang ?? (await this.languagesFor([userId])).get(userId) ?? 'si';
    const entry = isCatalogueType(input.type) ? catalogueEntry(input.type, input.ctx, now, lang) : null;
    const content = entry
      ? entry.inApp
      : inAppMessage(input.type as Exclude<InAppType, CatalogueType>, { streak: 0, daysAway: 0, ...input.ctx }, lang);
    if (input.surface) content.surface = input.surface;
    const category = input.push?.category ?? entry?.category ?? IN_APP_CATEGORY[input.type as Exclude<InAppType, CatalogueType>];
    const { key: textKey, edited } = await this.editedText(input.type, input.ctx);
    if (edited && textKey) {
      if (!edited.enabled && category !== 'transactional') return { inboxId: null, push: 'skipped:turned_off' };
      const r = applyTextOverride(textKey, edited, textVars(textKey, input.ctx), content, input.push?.message ?? null, lang);
      content.title = r.content.title;
      content.body = r.content.body;
      if (input.push && r.push) input = { ...input, push: { ...input.push, message: r.push } };
    }
    // The kill switch stops every non-transactional message, in-app as well as push.
    const killed = category !== 'transactional' && (await this.store.getKillSwitch());
    let logId: string | null = null;
    let push = 'none';
    if (killed) {
      if (input.push && !this.events.isOnline(userId)) await this.sendToUser(userId, input.push); // logs the skip
      return { inboxId: null, push: 'skipped:kill_switch' };
    }
    if (this.events.isOnline(userId)) {
      logId = await this.store.insertLog({
        userId,
        type: input.push?.type ?? input.type,
        category,
        channel: 'in_app',
        status: 'in_app',
        deviceCount: 0,
        holdout: false,
        sentAt: now,
        dedupeKey: input.push?.dedupeKey ?? input.dedupeKey ?? null,
      });
      push = logId ? 'in_app' : 'duplicate';
    } else if (input.push) {
      const r = await this.sendToUser(userId, input.push);
      logId = r.logId;
      push = r.status;
    }
    if (push === 'duplicate') return { inboxId: null, push };
    const item = await this.inbox.add({
      userId,
      type: input.type,
      category,
      ...content,
      groupKey: `maya-${input.type}`,
      logId,
      createdAt: now,
      expiresAt: entry ? entry.inboxExpiresAt : (input.push?.expiresAt ?? expiryFor(input.type, now)),
      // Pushes that free their key (transient skips, failed sends) are retried by the next run;
      // the inbox keeps its own key so those retries add no second item.
      dedupeKey: input.push?.dedupeKey
        ? `${input.push.type}:${input.push.dedupeKey}`
        : input.dedupeKey
          ? `${input.type}:${input.dedupeKey}`
          : null,
    });
    return { inboxId: item?.id ?? null, push };
  }

  /**
   * One catalogue message (Part B): its push (if the type has one) and in-app item come from
   * catalogue.ts. `key` makes it happen once per learner, however many times the event fires.
   */
  async notifyCatalogue(
    userId: string,
    type: CatalogueType,
    ctx: CatalogueCtx,
    opts: { key: string; surface?: Surface },
  ): Promise<{ inboxId: string | null; push: string }> {
    const lang = (await this.languagesFor([userId])).get(userId) ?? 'si';
    const entry = catalogueEntry(type, ctx, this.clock(), lang);
    const push: OutgoingNotification | null = entry.push
      ? { type, category: entry.category, cooldownHours: 0, message: entry.push, dedupeKey: opts.key, expiresAt: entry.pushExpiresAt }
      : null;
    return this.notify(userId, { type, ctx, push, dedupeKey: opts.key, surface: opts.surface, lang });
  }

  /**
   * Whether to show the after-call Premium offer: Starter learners only, and not for 14 days after
   * they closed it 3 times in a row (a click resets the run). A yes is logged as an in-app row.
   */
  async premiumOffer(userId: string): Promise<{ show: boolean; logId?: string }> {
    const now = this.clock();
    const tier = await this.store.planTier(userId);
    if (tier !== null && tier !== 'starter') return { show: false };
    // Replay the learner's recent offers oldest first: 3 dismissals in a row start a 14-day pause,
    // and the count starts again after it (a click, or an offer left without an answer, resets it).
    const recent = await this.store.recentOffers(userId, OFFER_TYPE, OFFER_HISTORY);
    let run = 0;
    let pausedUntil = 0;
    for (const o of [...recent].reverse()) {
      if (o.dismissedAt && !o.clickedAt) {
        run++;
        if (run === OFFER_DISMISSALS_TO_PAUSE) {
          pausedUntil = o.dismissedAt.getTime() + OFFER_PAUSE_MS;
          run = 0;
        }
      } else if (o.clickedAt) {
        run = 0;
        pausedUntil = 0; // a click ends any pause
      } else {
        run = 0;
      }
    }
    const paused = now.getTime() < pausedUntil;
    if (paused) return { show: false };
    const logId = await this.store.insertLog({
      userId,
      type: OFFER_TYPE,
      category: 'offers',
      channel: 'in_app',
      status: 'shown',
      deviceCount: 0,
      holdout: false,
      sentAt: now,
    });
    return logId ? { show: true, logId } : { show: false };
  }

  /**
   * Whether an admin turned this message off (Admin › Notifications). The same check notify()
   * makes, so a scheduler dry run can leave the message out exactly as the real run would.
   */
  async isTurnedOff(type: InAppType, ctx: NotifyInput['ctx']): Promise<boolean> {
    const { edited } = await this.editedText(type, ctx);
    if (!edited || edited.enabled) return false;
    const category = isCatalogueType(type) ? catalogueEntry(type, ctx, this.clock()).category : IN_APP_CATEGORY[type as Exclude<InAppType, CatalogueType>];
    return category !== 'transactional';
  }

  private async editedText(type: InAppType, ctx: NotifyInput['ctx']) {
    const key = this.texts ? textKeyFor(type, ctx) : null;
    return { key, edited: key ? await this.texts!.get(key) : null };
  }

  async killSwitchOn(): Promise<boolean> {
    return this.store.getKillSwitch();
  }

  async setKillSwitch(on: boolean, by: string): Promise<void> {
    await this.store.setKillSwitch(on, by, this.clock());
    this.logger.warn(`Notifications kill switch ${on ? 'ON' : 'OFF'} (by ${by})`);
  }

  /** The message language setting: Sinhala for everyone, English for everyone, or by country. */
  languageMode(): Promise<LanguageMode> {
    return this.store.getLanguageMode();
  }

  async setLanguageMode(mode: LanguageMode, by: string): Promise<void> {
    if (!LANGUAGE_MODES.includes(mode)) throw new Error(`Unknown language mode: ${String(mode)}`);
    await this.store.setLanguageMode(mode, by, this.clock());
    this.logger.log(`Notification language set to ${mode} (by ${by})`);
  }

  /** Each learner's message language under the current setting (phone numbers only read when it is by country). */
  async languagesFor(userIds: string[]): Promise<Map<string, Lang>> {
    const mode = await this.store.getLanguageMode();
    const phones = mode === 'country' ? await this.store.phoneNumbers(userIds) : new Map<string, string>();
    return new Map(userIds.map((u) => [u, languageFor(mode, phones.get(u))]));
  }

  /**
   * Runs the policy and sends to all of the learner's devices, or, in quiet hours, holds the
   * message until 08:00 (dropped if it would expire first). Removes dead tokens and logs the outcome.
   */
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

    if (!decision.send && decision.reason === 'quiet_hours') {
      const sendAfter = quietHoursEnd(now);
      if (n.expiresAt.getTime() <= sendAfter.getTime()) {
        const status = 'skipped:expired';
        const logId = await this.store.insertLog({ ...base, status, deviceCount: 0, holdout: false });
        return logId ? { logId, status } : duplicate;
      }
      const status = 'deferred';
      const logId = await this.store.insertLog({
        ...base,
        status,
        deviceCount: 0,
        holdout: false,
        sendAfter,
        expiresAt: n.expiresAt,
        payload: { cooldownHours: n.cooldownHours, message: n.message },
      });
      return logId ? { logId, status } : duplicate;
    }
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
    const status = await this.deliver(logId, tokens, n.type, n.message, n.expiresAt, now, !!n.dedupeKey);
    return { logId, status };
  }

  /**
   * Sends messages held overnight whose time has come. Each is claimed first (so two servers send it
   * once), then the policy runs again with today's kill switch, preferences and log: anything turned
   * off since the night before is not sent.
   */
  async sendDueDeferred(now: Date): Promise<DeferredRunReport> {
    const report: DeferredRunReport = { sent: 0, skipped: 0, expired: 0, failed: 0 };
    const rows = await this.store.dueDeferred(now, DEFERRED_BATCH);
    if (rows.length === 0) return report;
    const killSwitch = await this.store.getKillSwitch();
    for (const row of rows) {
      if (!row.expiresAt || row.expiresAt.getTime() <= now.getTime()) {
        await this.store.finishLog(row.id, 'expired', 0);
        report.expired++;
        continue;
      }
      if (!(await this.store.claimDeferred(row.id, now))) continue; // another run has it
      const [prefsRow, recent, lastPracticeAt, tokens] = await Promise.all([
        this.store.getPrefs(row.userId),
        this.store.recentLog(row.userId, new Date(now.getTime() - LOG_WINDOW_MS)),
        this.store.lastPracticeAt(row.userId),
        this.store.listTokens(row.userId),
      ]);
      const decision = decide({
        now,
        userId: row.userId,
        type: row.type,
        category: row.category,
        cooldownHours: row.payload.cooldownHours,
        prefs: toPreferences(prefsRow ?? DEFAULT_PREFS),
        killSwitch,
        recent,
        lastPracticeAt,
      });
      if (!decision.send || tokens.length === 0) {
        const reason = decision.send ? 'no_device' : decision.reason;
        await this.store.finishLog(row.id, `skipped:${reason}`, 0, TRANSIENT_SKIPS.has(reason) && !!row.dedupeKey);
        report.skipped++;
        continue;
      }
      const status = await this.deliver(row.id, tokens, row.type, row.payload.message, row.expiresAt, now, !!row.dedupeKey);
      if (status === 'sent') report.sent++;
      else report.failed++;
    }
    return report;
  }

  /** Sends one logged message to the devices and finishes its log row; returns 'sent' or 'failed'. */
  private async deliver(
    logId: string,
    tokens: string[],
    type: string,
    message: PushMessage,
    expiresAt: Date,
    now: Date,
    hasDedupeKey: boolean,
  ): Promise<string> {
    const ttlSeconds = Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)));
    let status = 'failed';
    let delivered = 0;
    try {
      const results = await this.sender.send(tokens, {
        ...message,
        ttlSeconds,
        tag: `maya-${type}`,
        data: { ...(message.data ?? {}), logId },
      });
      delivered = results.filter((r) => r.ok).length;
      status = delivered > 0 ? 'sent' : 'failed';
      const dead = results.filter((r) => r.dead).map((r) => r.token);
      if (dead.length) await this.store.deleteTokens(dead);
    } finally {
      // Nothing delivered (e.g. FCM down): free the key so the next run this hour retries.
      await this.store.finishLog(logId, status, delivered, status === 'failed' && hasDedupeKey);
    }
    return status;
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
