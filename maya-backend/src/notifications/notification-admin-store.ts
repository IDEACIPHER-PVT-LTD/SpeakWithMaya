import type { TextOverride } from './notification-texts.js';

/** Who a custom message goes to. Plans: 'premium' is every paid tier. */
export type PlanFilter = 'all' | 'starter' | 'premium';
export type Audience =
  | { kind: 'all'; plan: PlanFilter }
  | { kind: 'active' | 'inactive'; days: number; plan: PlanFilter }
  | { kind: 'user'; userId: string };

/** 'news' follows the learner's progress switch; 'offer' only pushes to learners who allowed offers. */
export type SendKind = 'news' | 'offer';

export interface AdminSendRow {
  id: string;
  title: string;
  body: string;
  link: string | null;
  kind: SendKind;
  audience: Audience;
  learners: number;
  createdAt: Date;
}

export interface SendStats {
  /** Pushes delivered to at least one device. */
  pushed: number;
  /** Opened or tapped, as a push or in the app. */
  opened: number;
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
  insertSend(row: Omit<AdminSendRow, 'id'>, by: string): Promise<string>;
  /** Newest first. */
  listSends(limit: number): Promise<AdminSendRow[]>;
  sendStats(ids: string[]): Promise<Map<string, SendStats>>;
}

export const NOTIFICATION_ADMIN_STORE = Symbol('NOTIFICATION_ADMIN_STORE');
export const CUSTOM_TYPE = 'admin_custom';
export const customKey = (sendId: string) => `custom:${sendId}`;
