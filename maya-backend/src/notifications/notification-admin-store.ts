import type { Text, TextOverride } from './notification-texts.js';
import type { Schedule } from './recurring-schedule.js';

/** Who a custom message goes to. Plans: 'premium' is every paid tier. */
export type PlanFilter = 'all' | 'starter' | 'premium';
export type Audience =
  | { kind: 'all'; plan: PlanFilter; isTest?: boolean }
  | { kind: 'active' | 'inactive'; days: number; plan: PlanFilter; isTest?: boolean }
  | { kind: 'user'; userId: string; isTest?: boolean };

/** 'news' follows the learner's progress switch; 'offer' only pushes to learners who allowed offers. */
export type SendKind = 'news' | 'offer';

export interface AdminSendRow {
  id: string;
  /**
   * The text: `si` is the Sinhala text (or, for a one-off send, the text as typed) and `en` the
   * English one; at least one is set. Each learner gets their language, or the other one.
   */
  si: Text | null;
  en: Text | null;
  link: string | null;
  kind: SendKind;
  audience: Audience;
  learners: number;
  createdAt: Date;
  /** Set when an admin's own automatic message made this send. */
  recurringId?: string | null;
  /** "Also send by email": each learner also gets it by email (news from newsletter@, offers from marketing@). */
  email?: boolean;
}

/** An admin's own automatic message: Sinhala and English text, sent on a schedule to a group. */
export interface RecurringRow extends Schedule {
  id: string;
  name: string;
  si: Text;
  en: Text;
  link: string | null;
  kind: SendKind;
  /** Re-read at every run. Never one learner. */
  audience: Exclude<Audience, { kind: 'user' }>;
  /** Each run is also emailed. */
  email?: boolean;
  enabled: boolean;
  /** Colombo date of the last run. */
  lastRunOn: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Where one learner of a send is: waiting ('pending'), being sent by a server ('sending'),
 * 'done', 'failed' (delivery threw), or 'expired' (still waiting after the message's 7 days).
 */
export type TargetStatus = 'pending' | 'sending' | 'done' | 'failed' | 'expired';

export interface SendTarget {
  sendId: string;
  userId: string;
}

export interface SendStats {
  /** Pushes delivered to at least one device. */
  pushed: number;
  /** Opened or tapped, as a push or in the app. */
  opened: number;
  /** Learners not reached yet (waiting or being sent). */
  waiting: number;
  failed: number;
  expired: number;
}

/** Storage for Admin › Notifications (Supabase in production, memory in tests). */
export interface NotificationAdminStore {
  listTextOverrides(): Promise<TextOverride[]>;
  saveTextOverride(o: TextOverride, by: string, now: Date): Promise<void>;
  deleteTextOverride(key: string): Promise<void>;
  /** Every learner on the plan, optionally only those who signed up before a time. */
  learnerIds(f: { plan: PlanFilter; signedUpBefore?: Date }): Promise<string[]>;
  /** The learner with this phone number (E.164), or null. */
  userIdByPhone(phone: string): Promise<string | null>;
  /** Records the send and queues every learner as 'pending'; nothing is recorded if queueing fails. */
  insertSend(row: Omit<AdminSendRow, 'id'>, by: string, userIds: string[]): Promise<string>;
  /** Newest first. */
  listSends(limit: number): Promise<AdminSendRow[]>;
  deleteSend(id: string): Promise<boolean>;
  sendsByIds(ids: string[]): Promise<AdminSendRow[]>;
  /** Moves up to `limit` waiting learners to 'sending' (claimed now). Two servers never get the same learner. */
  claimTargets(now: Date, limit: number): Promise<SendTarget[]>;
  finishTargets(sendId: string, userIds: string[], status: Exclude<TargetStatus, 'sending'>): Promise<void>;
  /** Learners a stopped server left in 'sending' since before `before` go back to waiting; returns how many. */
  releaseStaleTargets(before: Date): Promise<number>;
  sendStats(ids: string[]): Promise<Map<string, SendStats>>;
  /** Oldest first. */
  listRecurring(): Promise<RecurringRow[]>;
  insertRecurring(row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, by: string, now: Date): Promise<string>;
  /** False when there is no such message. */
  updateRecurring(id: string, row: Omit<RecurringRow, 'id' | 'lastRunOn' | 'createdAt' | 'updatedAt'>, by: string, now: Date): Promise<boolean>;
  deleteRecurring(id: string): Promise<boolean>;
  /** Marks the message as run on `date`; false if it already ran that day (another server got it). */
  claimRecurringRun(id: string, date: string): Promise<boolean>;
}

export const NOTIFICATION_ADMIN_STORE = Symbol('NOTIFICATION_ADMIN_STORE');
export const CUSTOM_TYPE = 'admin_custom';
export const customKey = (sendId: string) => `custom:${sendId}`;
