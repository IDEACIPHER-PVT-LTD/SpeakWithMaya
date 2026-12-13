/** Admin › Notifications: types from the backend and the page's form rules. */

export type Lang = 'si' | 'en';
export type Category = 'transactional' | 'reminders' | 'progress' | 'offers';
export type PlanFilter = 'all' | 'starter' | 'premium';
/** Which language learners get messages in: everyone Sinhala, everyone English, or by phone country. */
export type LanguageMode = 'si' | 'en' | 'country';

export const LANG_NAME: Record<Lang, string> = { si: 'Sinhala', en: 'English' };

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
  defaults: { si: Text; en: Text };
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
  si: Text | null;
  en: Text | null;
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

export function languagesSent(mode: LanguageMode): Lang[] {
  return mode === 'country' ? ['si', 'en'] : [mode];
}

export interface TextCounts {
  total: number;
  on: number;
  edited: number;
  off: number;
  byCategory: Record<Category, number>;
}

/** How the automatic messages are set up: how many, how many edited or turned off, per group. */
export function textCounts(items: AdminTextItem[]): TextCounts {
  const byCategory: Record<Category, number> = { reminders: 0, progress: 0, transactional: 0, offers: 0 };
  let edited = 0;
  let off = 0;
  for (const i of items) {
    byCategory[i.category]++;
    const st = textStatus(i);
    if (st === 'edited') edited++;
    if (st === 'off') off++;
  }
  return { total: items.length, on: items.length - off, edited, off, byCategory };
}

/**
 * The texts of a custom message, trimmed, with a blank language left out; or what to fix: every
 * language the setting sends must be written.
 */
export function customTexts(mode: LanguageMode, si: Text, en: Text): { si: Text | null; en: Text | null } | string {
  const out: Record<Lang, Text | null> = { si: null, en: null };
  for (const [lang, t] of [['si', si], ['en', en]] as const) {
    const title = t.title.trim();
    const body = t.body.trim();
    if (!title && !body) continue;
    if (!title || !body) return `Write both the ${LANG_NAME[lang]} title and message, or leave both empty.`;
    out[lang] = { title, body };
  }
  const missing = languagesSent(mode).find((l) => !out[l]);
  return missing ? `Write the ${LANG_NAME[missing]} title and message.` : out;
}
