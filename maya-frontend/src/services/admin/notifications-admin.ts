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
  /** The text (as typed, or the Sinhala of an automatic message) and, for automatic messages, the English. */
  si: Text | null;
  en: Text | null;
  /** Set when one of your automatic messages made this send. */
  recurringId?: string | null;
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
  /** "Also send by email" was on. */
  email?: boolean;
  /** How its emails went; null when it wasn't emailed. */
  emails?: EmailStats | null;
}

export interface EmailStats {
  queued: number;
  sent: number;
  /** No address, emails of this kind turned off, not confirmed, or the 2-a-week limit. */
  skipped: number;
  failed: number;
}

/** The address "Also send by email" sends from, by type. */
export const EMAIL_FROM = { news: 'newsletter@speakwithmaya.com', offer: 'marketing@speakwithmaya.com' } as const;

export function emailLine(e: EmailStats): string {
  const parts = [
    e.sent ? `${e.sent} sent` : '',
    e.skipped ? `${e.skipped} not sent (no address, turned off or limit reached)` : '',
    e.queued ? `${e.queued} waiting` : '',
    e.failed ? `${e.failed} failed` : '',
  ].filter(Boolean);
  return `Email: ${parts.length ? parts.join(' · ') : 'none yet'}`;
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

/** Where a system message shows up. */
export type SystemChannel = 'push_inapp' | 'inapp' | 'email';

export interface SystemMessage {
  key: string;
  label: string;
  channel: SystemChannel;
  when: string;
  /** Why it isn't in the editor. */
  why: string;
}

/** Messages the editor can't change, so the page can show all of them. */
export const SYSTEM_MESSAGES: SystemMessage[] = [
  {
    key: 'maintenance',
    label: 'Maintenance notice',
    channel: 'push_inapp',
    when: 'Before planned downtime: learners active today get it at the top of Home, with a push for learners not in the app.',
    why: 'Written each time, on Maintenance & SMS next to the maintenance screen.',
  },
  { key: 'weekly_card', label: 'Weekly report card', channel: 'inapp', when: 'Sunday, on Home: the week’s days, minutes and XP.', why: 'Built from the learner’s numbers, in English for everyone. Its push is in Automatic messages.' },
  { key: 'premium_offer', label: 'After-chat Premium offer', channel: 'inapp', when: 'Starter learners after a chat. Rests for 14 days after it is closed 3 times in a row.', why: 'A screen in the app, not a message.' },
  { key: 'admin_test', label: 'Test notification', channel: 'push_inapp', when: 'Sent to one learner when checking that notifications work: a toast in the app, or a push.', why: 'For testing only.' },
  { key: 'email_welcome', label: 'Welcome email', channel: 'email', when: 'After sign-up. Learners outside Sri Lanka are asked to confirm their email.', why: 'Emails have their own text, in English.' },
  { key: 'email_premium_welcome', label: 'Premium welcome and receipt', channel: 'email', when: 'After the first Premium payment, with the PDF invoice.', why: 'Emails have their own text, in English.' },
  { key: 'email_receipt', label: 'Payment receipt', channel: 'email', when: 'Every later Premium payment, with the PDF invoice.', why: 'Emails have their own text, in English.' },
  { key: 'email_payment_failed', label: 'Payment failed', channel: 'email', when: 'When a Premium charge fails.', why: 'Emails have their own text, in English.' },
  { key: 'email_intro_ending', label: 'Intro price ending', channel: 'email', when: 'Before the first full-price charge.', why: 'Emails have their own text, in English.' },
  { key: 'email_cancelled', label: 'Premium cancelled', channel: 'email', when: 'When a learner cancels Premium.', why: 'Emails have their own text, in English.' },
  { key: 'email_weekly_report', label: 'Weekly report email', channel: 'email', when: 'Sunday, after a week with practice.', why: 'Emails have their own text, in English.' },
  { key: 'email_week_away', label: 'A week away email', channel: 'email', when: '7 days after the last chat.', why: 'Emails have their own text, in English.' },
  { key: 'email_something_new', label: 'Something new email', channel: 'email', when: '14 days after the last chat, at the learner’s reminder hour.', why: 'Emails have their own text, in English.' },
];

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

/** "2026-12-20 22:00" in Colombo time as an ISO time, or null when it isn't a real date and time. */
function colomboIso(text: string): string | null {
  const m = DATE_TIME.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const probe = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+05:30`;
}

/** The downtime window typed in Colombo time, or what to fix. */
export function maintenanceWindow(start: string, end: string): { startsAt: string; endsAt: string } | string {
  const startsAt = colomboIso(start);
  if (!startsAt) return 'Write the start as YYYY-MM-DD HH:MM, for example 2026-12-20 22:00.';
  const endsAt = colomboIso(end);
  if (!endsAt) return 'Write the end as YYYY-MM-DD HH:MM, for example 2026-12-20 22:00.';
  if (Date.parse(endsAt) <= Date.parse(startsAt)) return 'The end must be after the start.';
  return { startsAt, endsAt };
}

export type Frequency = 'daily' | 'weekly' | 'monthly';

export interface Schedule {
  frequency: Frequency;
  /** 8 to 20, Colombo time. */
  hour: number;
  /** Weekly: 0 Sunday … 6 Saturday. */
  weekday: number | null;
  /** Monthly: 1 to 28. */
  monthDay: number | null;
}

/** An admin's own automatic message, as the backend returns it. */
export interface RecurringMessage extends Schedule {
  id: string;
  name: string;
  si: Text;
  en: Text;
  link: string | null;
  kind: 'news' | 'offer';
  audience: Exclude<StoredAudience, { kind: 'user' }>;
  /** Each run is also emailed. */
  email?: boolean;
  enabled: boolean;
  lastRunOn: string | null;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Whole hours a run can be set for (pushes at night would only wait until 8 AM). */
export const HOURS = Array.from({ length: 13 }, (_, i) => i + 8);

export function hourLabel(h: number): string {
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${h < 12 ? 'AM' : 'PM'}`;
}

const ordinal = (n: number) => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
};

/** "Every Monday at 6 PM" */
export function scheduleSummary(s: Schedule): string {
  const at = `at ${hourLabel(s.hour)}`;
  if (s.frequency === 'weekly') return `Every ${WEEKDAYS[s.weekday ?? 0]} ${at}`;
  if (s.frequency === 'monthly') return `Every month on the ${ordinal(s.monthDay ?? 1)} ${at}`;
  return `Every day ${at}`;
}

/** What to fix in the automatic message form, or null. */
export function recurringProblem(f: { name: string; si: Text; en: Text; frequency: Frequency; weekday: number | null; monthDay: string }): string | null {
  if (!f.name.trim()) return 'Give it a name, so you can find it in the list.';
  for (const [lang, t] of [['si', f.si], ['en', f.en]] as const) {
    if (!t.title.trim() || !t.body.trim()) return `Write the ${LANG_NAME[lang]} title and message.`;
  }
  if (f.frequency === 'weekly' && f.weekday === null) return 'Pick the day of the week.';
  if (f.frequency === 'monthly') {
    const d = Number(f.monthDay.trim());
    if (!/^\d+$/.test(f.monthDay.trim()) || d < 1 || d > 28) return 'Pick a day of the month from 1 to 28.';
  }
  return null;
}
