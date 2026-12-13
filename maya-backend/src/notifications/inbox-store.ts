import type { Category } from './notification-policy.js';

/** Where an in-app message shows: Home (urgent bar / strip / For-you card), a toast, or only the bell. */
export type Surface = 'urgent' | 'foryou' | 'toast' | 'bell';
export type InboxActionKind = 'week' | 'premium' | 'hint_packs' | 'route' | 'pay' | 'change_card';
// The Your week view's button is not an inbox action: it uses PracticeIntent on the app side.
export interface InboxAction {
  kind: InboxActionKind;
  target?: string;
}

export interface NewInboxItem {
  userId: string;
  type: string;
  category: Category;
  surface: Surface;
  priority: number;
  title: string;
  body: string;
  cta: string | null;
  action: InboxAction | null;
  groupKey: string;
  logId: string | null;
  payload: Record<string, unknown> | null;
  createdAt: Date;
  expiresAt: Date | null;
  /** At most one item per (learner, key): the push's dedupe key, so retried runs add nothing. */
  dedupeKey?: string | null;
}

export interface InboxItem extends Omit<NewInboxItem, 'userId' | 'dedupeKey'> {
  id: string;
  readAt: Date | null;
  dismissedAt: Date | null;
  resolvedAt: Date | null;
}

/** Items are kept this long, then never listed and deleted by the scheduler. */
export const INBOX_KEEP_MS = 30 * 24 * 3_600_000;

/** Storage for the in-app inbox (migration 039; Supabase in production, memory in tests). */
export interface InboxStore {
  /** Null when an item with the same (learner, dedupe key) already exists. */
  insert(item: NewInboxItem): Promise<InboxItem | null>;
  /** Not resolved, not expired at `now`, created after `now - 30 days`; newest first. */
  list(userId: string, now: Date): Promise<InboxItem[]>;
  /** True if it changed (the learner's own unread item). */
  markRead(userId: string, id: string, at: Date): Promise<boolean>;
  /** Ids changed. */
  markAllRead(userId: string, at: Date): Promise<string[]>;
  /** 'urgent' items cannot be dismissed. */
  dismiss(userId: string, id: string, at: Date): Promise<'ok' | 'not_found' | 'urgent'>;
  /** Id of the unread item sent with this log row, now read; null when none changed. */
  markReadByLog(userId: string, logId: string, at: Date): Promise<string | null>;
  /** Ids of the unresolved items with this group key, now resolved. */
  resolve(userId: string, groupKey: string, at: Date): Promise<string[]>;
  /** Deletes items created before `before`; returns how many. */
  purge(before: Date): Promise<number>;
}

export const INBOX_STORE = Symbol('INBOX_STORE');
