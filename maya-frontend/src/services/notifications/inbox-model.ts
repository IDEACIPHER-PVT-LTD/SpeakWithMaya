/**
 * In-app messages (GET /v1/notifications/inbox) and the pure rules for where each one shows.
 * The text is written by the server; this file only decides order and placement.
 */

export type Surface = 'urgent' | 'foryou' | 'toast' | 'bell';
export type InboxActionKind = 'week' | 'premium' | 'hint_packs' | 'route' | 'pay' | 'change_card';

export interface InboxAction {
  kind: InboxActionKind;
  target?: string;
}

/** Same shape as the server's InboxItemDto. */
export interface InboxItem {
  id: string;
  type: string;
  surface: Surface;
  priority: number;
  title: string;
  body: string;
  cta: string | null;
  action: InboxAction | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
  expiresAt: string | null;
  read: boolean;
  /** Closed with ✕: gone from Home, still in the bell. */
  dismissed: boolean;
}

export interface InboxView {
  items: InboxItem[];
  unread: number;
}

/** Home shows at most this many urgent + For-you messages. */
export const STRIP_MAX = 3;

/** Not expired at `now` (the server also leaves expired ones out, this covers an open app). */
export function isVisible(item: InboxItem, now: Date): boolean {
  return !item.expiresAt || Date.parse(item.expiresAt) > now.getTime();
}

const byPriorityThenNewest = (a: InboxItem, b: InboxItem) =>
  b.priority - a.priority || Date.parse(b.createdAt) - Date.parse(a.createdAt);

/** Urgent first (they stay until resolved), then unread For-you messages not closed; at most 3. */
export function stripItems(items: InboxItem[], now: Date): InboxItem[] {
  const visible = items.filter((i) => isVisible(i, now));
  const urgent = visible.filter((i) => i.surface === 'urgent').sort(byPriorityThenNewest);
  const forYou = visible.filter((i) => i.surface === 'foryou' && !i.read && !i.dismissed).sort(byPriorityThenNewest);
  return [...urgent, ...forYou].slice(0, STRIP_MAX);
}

export function unreadCount(items: InboxItem[], now: Date): number {
  return items.filter((i) => !i.read && isVisible(i, now)).length;
}

const colomboDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The bell's sections, newest first, split on the Asia/Colombo day; empty sections are left out. */
export function bellGroups(items: InboxItem[], now: Date): { label: 'Today' | 'Earlier'; items: InboxItem[] }[] {
  const today = colomboDay.format(now);
  const visible = items.filter((i) => isVisible(i, now)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const groups = [
    { label: 'Today' as const, items: visible.filter((i) => colomboDay.format(new Date(i.createdAt)) === today) },
    { label: 'Earlier' as const, items: visible.filter((i) => colomboDay.format(new Date(i.createdAt)) !== today) },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** Toasts wait while the learner is on a call screen. */
export function isCallRoute(pathname: string): boolean {
  return /^\/call(\/|$)/.test(pathname) || /^\/onboarding\/call(\/|$)/.test(pathname);
}

const colomboTime = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit', hour12: true });
const colomboWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', weekday: 'short' });
const colomboDayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short' });
const DAY_MS = 86_400_000;

/** A row's time: "9:15 AM" today, "Sat" within the last 6 days, "5 Dec" before that (Asia/Colombo). */
export function timeLabel(iso: string, now: Date): string {
  const at = new Date(iso);
  const today = colomboDay.format(now);
  const day = colomboDay.format(at);
  if (day === today) return colomboTime.format(at).replace(/ /g, ' ');
  const daysAgo = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);
  if (daysAgo > 0 && daysAgo < 7) return colomboWeekday.format(at);
  return colomboDayMonth.format(at);
}
