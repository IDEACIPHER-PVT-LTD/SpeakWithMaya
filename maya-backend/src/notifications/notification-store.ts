import type { Category, LogEntry } from './notification-policy.js';
import type { PracticeSession } from './practice.js';
import type { PushMessage } from './senders/push-sender.js';
import type { XpEventRow, XpProgressRow, XpSessionRow } from '../common/xp-calculator.js';
import type { LanguageMode } from './notification-language.js';

/** The rows the shared XP calculator needs (same columns the leaderboard reads). */
export interface XpRows {
  progressRows: XpProgressRow[];
  sessionRows: XpSessionRow[];
  xpEventRows: XpEventRow[];
}

export type Platform = 'web' | 'android' | 'ios';

/** Profile facts the Part B schedule needs. */
export interface LearnerProfileFacts {
  signupAt: Date | null;
  tier: string | null;
  planStatus: string | null;
  /** profiles.minutes_reset_at: end of the current period (rolling 24h for Starter, 30d for Premium). */
  periodEnd: Date | null;
  allowanceMinutes?: number | null;
  usedMinutes?: number | null;
}

export interface SubscriptionFactsRow {
  status: string;
  introCyclesRemaining: number;
  installmentsPaid: number;
  nextBillingDate: string | null;
}

/** Log type written when a learner opens the intro offer (POST /v1/notifications/offer-viewed). */
export const OFFER_VIEWED_TYPE = 'offer_viewed';

export interface PrefsRow {
  reminders: boolean;
  progress: boolean;
  offers: boolean;
  reminderHour: number | null;
  offersConsentAt: string | null;
  offersConsentSource: string | null;
}

export interface NewLogRow {
  userId: string;
  type: string;
  category: Category;
  status: string;
  deviceCount: number;
  holdout: boolean;
  sentAt: Date;
  /** Unique per (user, type) when set: a second row with the same key is refused. */
  dedupeKey?: string | null;
  /** Default 'push'. In-app rows never count toward push caps. */
  channel?: 'push' | 'in_app';
  /** Held rows (status 'deferred'): when to send, when to give up, and what to send. */
  sendAfter?: Date | null;
  expiresAt?: Date | null;
  payload?: DeferredPayload | null;
}

/** What a held notification needs to be sent later exactly as it was built. */
export interface DeferredPayload {
  cooldownHours: number;
  message: PushMessage;
}

export interface DeferredRow {
  id: string;
  userId: string;
  type: string;
  category: Category;
  dedupeKey: string | null;
  expiresAt: Date | null;
  payload: DeferredPayload;
}

export interface OfferRow {
  sentAt: Date;
  clickedAt: Date | null;
  dismissedAt: Date | null;
}

export type LogMark = 'opened' | 'clicked' | 'dismissed';

/** Storage used by NotificationsService (Supabase in production, memory in tests). */
export interface NotificationStore {
  /** Insert or move a token to this learner. */
  upsertDevice(userId: string, platform: Platform, token: string, now: Date, appVersion?: string): Promise<void>;
  deleteDevice(userId: string, token: string): Promise<void>;
  deleteTokens(tokens: string[]): Promise<void>;
  listTokens(userId: string): Promise<string[]>;
  getPrefs(userId: string): Promise<PrefsRow | null>;
  savePrefs(userId: string, prefs: PrefsRow, now: Date): Promise<void>;
  getKillSwitch(): Promise<boolean>;
  setKillSwitch(on: boolean, by: string, now: Date): Promise<void>;
  /** The message language setting (Admin › Notifications); Sinhala when unset or unreadable. */
  getLanguageMode(): Promise<LanguageMode>;
  setLanguageMode(mode: LanguageMode, by: string, now: Date): Promise<void>;
  /** Push log rows since `since`, newest first (in-app rows are left out). */
  recentLog(userId: string, since: Date): Promise<LogEntry[]>;
  /** New row id, or null when a row with the same (user, type, dedupeKey) already exists. */
  insertLog(row: NewLogRow): Promise<string | null>;
  /**
   * Final status and delivered-device count of a send that was logged before sending.
   * `releaseKey` clears the row's dedupe key so a later run may try again (failed sends).
   */
  finishLog(logId: string, status: string, deviceCount: number, releaseKey?: boolean): Promise<void>;
  /** Set opened_at / clicked_at / dismissed_at on the learner's own row, once. */
  markLog(userId: string, logId: string, field: LogMark, at: Date): Promise<void>;
  /** The learner's newest in-app rows of this type. */
  recentOffers(userId: string, type: string, limit: number): Promise<OfferRow[]>;
  /** profiles.plan_tier, or null when unknown. */
  planTier(userId: string): Promise<string | null>;
  lastPracticeAt(userId: string): Promise<Date | null>;

  // ── Scheduler ──
  /** Marks 'sending' rows logged before `before` as failed and frees their dedupe key; returns how many. */
  releaseStaleSending(before: Date): Promise<number>;
  /** Every learner with at least one push device, once each. */
  listPushUserIds(): Promise<string[]>;
  /** Learners with a session of at least 60 s started at or after `since`, once each (in-app reaches them without a device). */
  activeUserIds(since: Date): Promise<string[]>;
  /** XP rows of these learners: every roadmap progress row (a level counts once), sessions and XP events since `since`. */
  xpRows(userIds: string[], since: Date): Promise<XpRows>;
  /** Saved preferences; learners with none saved are missing (caller applies defaults). */
  getPrefsMany(userIds: string[]): Promise<Map<string, PrefsRow>>;
  /** Sessions of at least 60 s started at or after `since`; learners with none are missing. */
  practiceSessions(userIds: string[], since: Date): Promise<Map<string, PracticeSession[]>>;
  /** profiles.daily_goal_minutes; learners without one are missing. */
  dailyGoals(userIds: string[]): Promise<Map<string, number>>;
  /** profiles.phone_number; learners without one are missing. */
  phoneNumbers(userIds: string[]): Promise<Map<string, string>>;
  /** Sign-up time, plan and paid-period end from profiles; learners without a profile are missing. */
  learnerFacts(userIds: string[]): Promise<Map<string, LearnerProfileFacts>>;
  /** The newest card subscription of each learner. */
  subscriptionFacts(userIds: string[]): Promise<Map<string, SubscriptionFactsRow>>;
  /** The newest intro-offer view (in-app log row) since `since`, per learner. */
  offerViews(userIds: string[], since: Date): Promise<Map<string, Date>>;
  /** Held rows whose send time has come, oldest first. */
  dueDeferred(now: Date, limit: number): Promise<DeferredRow[]>;
  /** Moves a held row to 'sending' (sent_at = now) if it is still held; true only for the run that won. */
  claimDeferred(id: string, now: Date): Promise<boolean>;
}

export const NOTIFICATION_STORE = Symbol('NOTIFICATION_STORE');
