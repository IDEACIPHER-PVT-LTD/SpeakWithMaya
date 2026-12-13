import { CATALOGUE_TYPES, catalogueEntry, type CatalogueCtx, type CatalogueType } from './catalogue.js';
import type { Category } from './notification-policy.js';
import type { WeekStats } from './in-app-messages.js';
import { nudgeMessage, weeklySummaryMessage, type Lang } from './messages.js';
import type { PushMessage } from './senders/push-sender.js';

/**
 * Admin-edited text for the automatic notifications (Admin › Notifications). The code text is the
 * default; an override replaces the title and body (Sinhala, English or both) and can turn a
 * message off. Numbers still come only from the learner's data,
 * through placeholders such as {streak}. Email text is not edited here.
 */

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

export interface TextInfo {
  key: string;
  label: string;
  when: string;
  category: Category;
  /** Billing and account messages always go out. */
  canTurnOff: boolean;
  langs: Lang[];
  defaults: { si: Text; en: Text };
  placeholders: string[];
}

const ADMIN_TYPED: CatalogueType[] = ['new_conversations', 'maintenance'];
const NUDGES = ['daily_reminder', 'streak_risk', 'winback_3d'] as const;
const WEEKLY = ['weekly_summary', 'weekly_summary_empty'] as const;

export const TEXT_KEYS: string[] = [...CATALOGUE_TYPES.filter((t) => !ADMIN_TYPED.includes(t)), ...NUDGES, ...WEEKLY];

/** Admin-facing names, in English. */
const ABOUT: Record<string, { label: string; when: string }> = {
  first_call_done: { label: 'First chat done', when: 'After the learner’s first chat.' },
  daily_goal_done: { label: 'Daily goal reached', when: 'When today’s minutes reach the learner’s goal.' },
  streak_milestone: { label: 'Streak milestone', when: 'At 3, 7, 14, 30, 50 and 100 days in a row.' },
  xp_level_up: { label: 'XP level up', when: 'When a chat takes the learner to a new XP level.' },
  level_complete: { label: 'Roadmap level complete', when: 'When a roadmap level is passed for the first time.' },
  level2_preview: { label: 'Level 2 is locked', when: 'Starter learners, after passing Level 1.' },
  hints_low: { label: 'Hints running low', when: 'When 5 or fewer hints are left (once a week).' },
  out_of_hints: { label: 'Out of hints', when: 'Starter learners who ask for a hint with none left (once a day).' },
  welcome_premium: { label: 'Welcome to Premium', when: 'After a first Premium payment.' },
  payment_failed: { label: 'Payment failed', when: 'When a Premium charge fails.' },
  back_on_starter: { label: 'Back on Starter', when: 'When Premium ends.' },
  premium_ending: { label: 'Premium ending', when: '2 days before a cancelled Premium ends.' },
  intro_ending: { label: 'Intro price ending', when: '5 days before the first full-price charge.' },
  first_call_nudge: { label: 'Start your first chat', when: 'Signed up but no chat yet.' },
  day2_nudge: { label: 'Day 2 nudge', when: 'The day after the first chat, with no chat yet today.' },
  day3_nudge: { label: 'Day 3 nudge', when: 'Two days after the first chat, with no chat yet today.' },
  minutes_back: { label: 'Talk time is back', when: 'Starter learners who used all their minutes yesterday.' },
  week_away: { label: 'A week away', when: '7 days after the last chat.' },
  upgrade_minutes: { label: 'Upgrade: daily minutes', when: 'Starter learners who often hit the daily limit (only with offers allowed).' },
  upgrade_intro: { label: 'Upgrade: intro price', when: '3 days after viewing the intro offer without buying (only with offers allowed).' },
  daily_reminder: { label: 'Daily reminder', when: 'At the learner’s reminder hour, when they haven’t chatted today.' },
  streak_risk: { label: 'Streak at risk', when: 'Evening, when a streak would end today.' },
  winback_3d: { label: 'Come back (3 days away)', when: '3 days after the last chat.' },
  weekly_summary: { label: 'Weekly report', when: 'Sunday, after a week with practice.' },
  weekly_summary_empty: { label: 'Weekly report: no practice', when: 'Sunday, after a week with no chats.' },
};

// Values that stand in for each placeholder when the default text is built, then are swapped back.
const NUM = { level: 9102, nextLevel: 9103, minutes: 9106, days: 9109 } as const;
const STR = ['streak', 'nextLevelTitle', 'hintsLeft', 'goalMinutes', 'minutes', 'hintsPerMonth', 'price', 'introPrice', 'date', 'daysAway'] as const;
/**
 * Numbers that English counts with a word. Each gets a second placeholder that brings the word:
 * {daysText} is "1 day" or "3 days". Sinhala uses the same word for any number, so needs none.
 */
const COUNTED: Record<string, string> = { streak: 'day', minutes: 'minute', daysAway: 'day', days: 'day' };
const PLACEHOLDER_ORDER = [
  'streak',
  'streakText',
  'level',
  'nextLevel',
  'nextLevelTitle',
  'hintsLeft',
  'goalMinutes',
  'minutes',
  'minutesText',
  'hintsPerMonth',
  'date',
  'price',
  'introPrice',
  'daysAway',
  'daysAwayText',
  'days',
  'daysText',
];

const COUNTED_RE = /\{(streak|minutes|daysAway|days)\}\s+(day|minute)(s?)\b/gi;

/** English that writes the word after a counted number itself ("{days} days"), which reads "1 days" for one. */
export function countedWordProblems(text: string): { wrote: string; use: string }[] {
  return [...text.matchAll(COUNTED_RE)]
    .filter((m) => m[2].toLowerCase() === COUNTED[m[1]])
    .map((m) => ({ wrote: m[0], use: ph(`${m[1]}Text`) }));
}

/** The code's English with each "{n} days" turned into the placeholder that brings its own word. */
function countedEnglish(t: Text): Text {
  const swap = (x: string) => x.replace(COUNTED_RE, (all, name: string, word: string) => (word.toLowerCase() === COUNTED[name] ? ph(`${name}Text`) : all));
  return { title: swap(t.title), body: swap(t.body) };
}

const counted = (n: number | undefined, word: string) => (n === undefined ? undefined : `${n} ${word}${n === 1 ? '' : 's'}`);

const ph = (name: string) => `{${name}}`;

function unSentinel(t: Text): Text {
  const swap = (s: string) =>
    Object.entries(NUM).reduce((acc, [name, n]) => acc.split(String(n)).join(ph(name)), s);
  return { title: swap(t.title), body: swap(t.body) };
}

const used = (texts: Text[]) => PLACEHOLDER_ORDER.filter((p) => texts.some((t) => t.title.includes(ph(p)) || t.body.includes(ph(p))));

function defaultsFor(key: string, now: Date): { si: Text; en: Text; category: Category } {
  if ((NUDGES as readonly string[]).includes(key)) {
    const ctx = { streak: ph('streak'), daysAway: ph('daysAway') } as unknown as { streak: number; daysAway: number };
    const m = (lang: Lang) => nudgeMessage(key as (typeof NUDGES)[number], ctx, lang);
    return { si: pick(m('si')), en: countedEnglish(pick(m('en'))), category: 'reminders' };
  }
  if ((WEEKLY as readonly string[]).includes(key)) {
    const week = key === 'weekly_summary' ? { minutes: NUM.minutes, days: NUM.days } : { minutes: 0, days: 0 };
    return { si: unSentinel(pick(weeklySummaryMessage(week, 'si'))), en: countedEnglish(unSentinel(pick(weeklySummaryMessage(week, 'en')))), category: 'progress' };
  }
  const ctx: Record<string, unknown> = { level: NUM.level };
  for (const s of STR) ctx[s] ??= ph(s);
  const text = (lang: Lang): Text => {
    const e = catalogueEntry(key as CatalogueType, ctx as CatalogueCtx, now, lang);
    return unSentinel({ title: e.inApp.title, body: e.inApp.body });
  };
  return { si: text('si'), en: countedEnglish(text('en')), category: catalogueEntry(key as CatalogueType, ctx as CatalogueCtx, now).category };
}

const pick = (m: PushMessage): Text => ({ title: m.title, body: m.body });

/** The editor label of an automatic message, for reports; null when it has none. */
export function textLabel(key: string): string | null {
  return ABOUT[key]?.label ?? null;
}

export function textCatalogue(now: Date): TextInfo[] {
  return TEXT_KEYS.map((key) => {
    const d = defaultsFor(key, now);
    return {
      key,
      label: ABOUT[key]?.label ?? key,
      when: ABOUT[key]?.when ?? '',
      category: d.category,
      canTurnOff: d.category !== 'transactional',
      langs: ['si', 'en'],
      defaults: { si: d.si, en: d.en },
      placeholders: used([d.si, d.en]),
    };
  });
}

/** Replaces {name} with its value; names without a value become empty. */
export function fillTemplate(t: string, vars: Record<string, string | number | undefined>): string {
  return t.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name] ?? '') : all));
}

/** Placeholders in `t` that the message can't fill, once each. */
export function unknownPlaceholders(t: string, allowed: string[]): string[] {
  const names = [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  return [...new Set(names.filter((n) => !allowed.includes(n)))];
}

type Ctx = CatalogueCtx & { streak?: number; daysAway?: number; week?: WeekStats };

/** The text key an in-app type is edited under, or null when its text is not editable. */
export function textKeyFor(type: string, ctx: Ctx): string | null {
  if (type === 'weekly_report') return (ctx.week?.minutes ?? 0) > 0 ? 'weekly_summary' : 'weekly_summary_empty';
  return TEXT_KEYS.includes(type) && !(WEEKLY as readonly string[]).includes(type) ? type : null;
}

/** The values placeholders are filled with, from the message context. */
export function textVars(key: string, ctx: Ctx): Record<string, string | number | undefined> {
  if ((WEEKLY as readonly string[]).includes(key)) {
    const days = ctx.week?.days ?? 0;
    const minutes = Math.floor(ctx.week?.minutes ?? 0);
    return { days, daysText: counted(days, 'day'), minutes, minutesText: counted(minutes, 'minute') };
  }
  return {
    streakText: counted(ctx.streak, 'day'),
    daysAwayText: counted(ctx.daysAway, 'day'),
    minutesText: counted(ctx.minutes, 'minute'),
    streak: ctx.streak,
    level: ctx.level,
    nextLevel: ctx.level !== undefined ? ctx.level + 1 : undefined,
    nextLevelTitle: ctx.nextLevelTitle,
    hintsLeft: ctx.hintsLeft,
    goalMinutes: ctx.goalMinutes,
    minutes: ctx.minutes,
    hintsPerMonth: ctx.hintsPerMonth,
    date: ctx.date,
    price: ctx.price,
    introPrice: ctx.introPrice,
    daysAway: ctx.daysAway,
  };
}

/**
 * The texts after an override, in the learner's language for the in-app item (except the weekly
 * card, which keeps its own text) and the push, falling back to the code text where that language
 * was not edited.
 */
export function applyTextOverride(
  key: string,
  ov: TextOverride,
  vars: Record<string, string | number | undefined>,
  content: Text,
  push: PushMessage | null,
  lang: Lang,
): { content: Text; push: PushMessage | null } {
  const fill = (t: Text): Text => ({ title: fillTemplate(t.title, vars), body: fillTemplate(t.body, vars) });
  const edited = ov[lang];
  const inApp = edited && !(WEEKLY as readonly string[]).includes(key) ? fill(edited) : content;
  return { content: inApp, push: push && edited ? { ...push, ...fill(edited) } : push };
}
