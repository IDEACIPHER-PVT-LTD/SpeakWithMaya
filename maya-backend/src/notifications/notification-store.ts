import type { Category, LogEntry } from './notification-policy.js';
import type { PracticeSession } from './practice.js';

export type Platform = 'web' | 'android' | 'ios';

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
}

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
  /** Log rows since `since`, newest first. */
  recentLog(userId: string, since: Date): Promise<LogEntry[]>;
  /** New row id, or null when a row with the same (user, type, dedupeKey) already exists. */
  insertLog(row: NewLogRow): Promise<string | null>;
  /**
   * Final status and delivered-device count of a send that was logged before sending.
   * `releaseKey` clears the row's dedupe key so a later run may try again (failed sends).
   */
  finishLog(logId: string, status: string, deviceCount: number, releaseKey?: boolean): Promise<void>;
  /** Set opened_at / clicked_at on the learner's own row, once. */
  markLog(userId: string, logId: string, field: 'opened' | 'clicked', at: Date): Promise<void>;
  lastPracticeAt(userId: string): Promise<Date | null>;

  // ── Scheduler ──
  /** Marks 'sending' rows logged before `before` as failed and frees their dedupe key; returns how many. */
  releaseStaleSending(before: Date): Promise<number>;
  /** Every learner with at least one push device, once each. */
  listPushUserIds(): Promise<string[]>;
  /** Saved preferences; learners with none saved are missing (caller applies defaults). */
  getPrefsMany(userIds: string[]): Promise<Map<string, PrefsRow>>;
  /** Sessions of at least 60 s started at or after `since`; learners with none are missing. */
  practiceSessions(userIds: string[], since: Date): Promise<Map<string, PracticeSession[]>>;
  /** profiles.daily_goal_minutes; learners without one are missing. */
  dailyGoals(userIds: string[]): Promise<Map<string, number>>;
}

export const NOTIFICATION_STORE = Symbol('NOTIFICATION_STORE');
