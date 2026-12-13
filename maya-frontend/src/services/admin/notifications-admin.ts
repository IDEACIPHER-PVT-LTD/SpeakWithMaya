/** Admin › Notifications: types from the backend and the page's form rules. */

export type Lang = 'si' | 'en';
export type Category = 'transactional' | 'reminders' | 'progress' | 'offers';
export type PlanFilter = 'all' | 'starter' | 'premium';

export interface Text {
  title: string;
  body: string;
}

export interface TextOverride {
  key: string;
  enabled: boolean;
  si: Text | null;
  en: Text | null;
  updatedAt: string | null;
}

export interface AdminTextItem {
  key: string;
  label: string;
  when: string;
  category: Category;
  canTurnOff: boolean;
  langs: Lang[];
  defaults: { si: Text; en?: Text };
  placeholders: string[];
  override: TextOverride | null;
}

/** What the page sends: one learner is picked by phone number. */
export type AudienceInput =
  | { kind: 'all'; plan: PlanFilter }
  | { kind: 'active' | 'inactive'; days: number; plan: PlanFilter }
  | { kind: 'user'; phone: string };

/** What the history returns: one learner is stored by id. */
export type StoredAudience =
  | { kind: 'all'; plan: PlanFilter }
  | { kind: 'active' | 'inactive'; days: number; plan: PlanFilter }
  | { kind: 'user'; userId: string };

export interface SendHistoryItem {
  id: string;
  title: string;
  body: string;
  link: string | null;
  kind: 'news' | 'offer';
  audience: StoredAudience;
  learners: number;
  createdAt: string;
  pushed: number;
  opened: number;
  /** Learners reached (in-app item given; the push follows the usual rules). */
  delivered: number;
  /** In the queue, reached within seconds (or after notifications are resumed). */
  waiting: number;
  failed: number;
  /** Still waiting when the message's 7 days ran out. */
  expired: number;
}

/** "120 of 500 reached · 380 waiting · 2 failed" */
export function progressLine(h: Pick<SendHistoryItem, 'learners' | 'delivered' | 'waiting' | 'failed' | 'expired'>): string {
  const parts = [`${h.delivered} of ${h.learners} reached`];
  if (h.waiting) parts.push(`${h.waiting} waiting`);
  if (h.failed) parts.push(`${h.failed} failed`);
  if (h.expired) parts.push(`${h.expired} dropped after 7 days`);
  return parts.join(' · ');
}

export type Who = 'all' | 'active' | 'inactive' | 'user';

export function textStatus(t: AdminTextItem): 'default' | 'edited' | 'off' {
  if (!t.override) return 'default';
  return t.override.enabled ? 'edited' : 'off';
}

export function unknownPlaceholders(text: string, allowed: string[]): string[] {
  const names = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  return [...new Set(names.filter((n) => !allowed.includes(n)))];
}

/** The audience to send, or a message saying what to fix. */
export function buildAudience(f: { who: Who; plan: PlanFilter; days: string; phone: string }): AudienceInput | string {
  if (f.who === 'user') {
    const phone = f.phone.trim();
    return /^\+?[0-9 ()-]{7,20}$/.test(phone) ? { kind: 'user', phone } : 'Type the learner’s phone number.';
  }
  if (f.who === 'all') return { kind: 'all', plan: f.plan };
  const days = f.days.trim();
  const n = Number(days);
  if (!/^\d+$/.test(days) || n < 1 || n > 365) return 'Days must be a whole number from 1 to 365.';
  return { kind: f.who, days: n, plan: f.plan };
}

const PLAN_WORD: Record<PlanFilter, string> = { all: 'All', starter: 'Starter', premium: 'Premium' };
const dayWord = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export function audienceSummary(a: StoredAudience): string {
  if (a.kind === 'user') return 'One learner';
  const who = `${PLAN_WORD[a.plan]} learners`;
  if (a.kind === 'all') return who;
  return a.kind === 'active' ? `${who} active in the last ${dayWord(a.days)}` : `${who} away ${a.days}+ ${a.days === 1 ? 'day' : 'days'}`;
}
