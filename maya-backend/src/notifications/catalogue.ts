import type { Category } from './notification-policy.js';
import type { InAppContent } from './in-app-messages.js';
import type { InboxAction, Surface } from './inbox-store.js';
import { colomboDate } from './practice.js';
import type { PushMessage } from './senders/push-sender.js';
import type { Lang } from './messages.js';

/**
 * Part B of the catalogue (canvas board "Catalogue", approved doc "How Maya's notifications
 * behave"). Push texts are the Sinhala-English mix from the canvas push boards. In-app text reuses
 * the push text where there is one (in-app is Sinhala only); in-app-only rows have Sinhala text
 * with their approved English version kept beside it (`en`). Numbers and prices come only
 * from the context (learner data and the plan catalogue), never typed here.
 */

export const CATALOGUE_TYPES = [
  'first_call_done',
  'daily_goal_done',
  'streak_milestone',
  'xp_level_up',
  'level_complete',
  'level2_preview',
  'hints_low',
  'out_of_hints',
  'welcome_premium',
  'payment_failed',
  'back_on_starter',
  'premium_ending',
  'intro_ending',
  'first_call_nudge',
  'day2_nudge',
  'day3_nudge',
  'minutes_back',
  'week_away',
  'new_conversations',
  'maintenance',
  'upgrade_minutes',
  'upgrade_intro',
] as const;
export type CatalogueType = (typeof CATALOGUE_TYPES)[number];

export const isCatalogueType = (t: string): t is CatalogueType => (CATALOGUE_TYPES as readonly string[]).includes(t);

export interface CatalogueCtx {
  streak?: number;
  level?: number;
  nextLevelTitle?: string;
  hintsLeft?: number;
  goalMinutes?: number;
  /** Starter daily minutes, from the plan catalogue. */
  minutes?: number;
  hintsPerMonth?: number;
  /** Full Premium price and intro price, formatted from the plan catalogue. */
  price?: string;
  introPrice?: string;
  /** A date shown to the learner, e.g. "18 Dec". */
  date?: string;
  /** YYYY-MM-DD of the first full-price charge (intro_ending), for the email. */
  chargeOn?: string;
  /** Admin-typed text (new conversations, maintenance). */
  title?: string;
  body?: string;
  /** ISO time: end of a maintenance window or of a cancelled Premium period. */
  endsAt?: string;
}

export interface CatalogueEntry {
  category: Category;
  push: PushMessage | null;
  inApp: InAppContent;
  /** When the inbox item stops showing (null: until resolved or the 30-day purge). */
  inboxExpiresAt: Date | null;
  /** FCM time to live for the push (devices drop it after this). */
  pushExpiresAt: Date;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PUSH_TTL_UNTIL_FIXED = 7 * DAY;

function colomboAt(now: Date, hhmm: string, addDays = 0): Date {
  return new Date(Date.parse(`${colomboDate(now)}T${hhmm}:00+05:30`) + addDays * DAY);
}
const nextMidnight = (now: Date) => colomboAt(now, '00:00', 1);
const after = (now: Date, ms: number) => new Date(now.getTime() + ms);

const route = (target: string): InboxAction => ({ kind: 'route', target });
const PREMIUM: InboxAction = { kind: 'premium' };
const HINTS: InboxAction = { kind: 'hint_packs' };

interface Row {
  category: Category;
  push: PushMessage | null;
  surface: Surface;
  priority: number;
  /** In-app text when it differs from the push (in-app-only rows, admin text). */
  inApp?: { title: string; body: string };
  /** The English text, for the in-app item and the push alike (the Sinhala is `inApp` or the push). */
  en: { title: string; body: string };
  cta?: string | null;
  action: InboxAction | null;
  payload?: Record<string, unknown> | null;
  expires: Date | null;
}

const p = (title: string, body: string, link = '/dashboard'): PushMessage => ({ title, body, link });

const plural = (n: number | string, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function row(type: CatalogueType, c: CatalogueCtx, now: Date): Row {
  const streak = c.streak ?? 0;
  const level = c.level ?? 1;
  switch (type) {
    case 'first_call_done':
      return { category: 'progress', push: null, surface: 'toast', priority: 0, inApp: { title: 'පළවෙනි chat එක ඉවරයි! 🎉', body: 'ඔයා කොහොමද කළේ කියලා feedback එකෙන් බලන්න.' }, en: { title: 'Your first chat is done! 🎉', body: 'See how it went in your feedback.' }, action: route('/history'), expires: after(now, 7 * DAY) };
    case 'daily_goal_done':
      return { category: 'progress', push: null, surface: 'toast', priority: 0, inApp: { title: 'අද goal එක complete! ✅', body: `අද විනාඩි ${c.goalMinutes ?? 0}ක් කතා කළා. නියම වැඩක්!` }, en: { title: 'Daily goal done ✅', body: `You spoke for ${c.goalMinutes ?? 0} minutes today. Nice work!` }, action: null, expires: nextMidnight(now) };
    case 'streak_milestone':
      return {
        category: 'progress',
        push: p(
          `දවස් ${streak}ක streak එකක්! 🔥`,
          streak >= 7
            ? 'නියමයි! සතියක්ම එක දවසක්වත් මඟ නොහැර practice කළා. මේ විදියටම යමු! 💪'
            : `නියමයි! දවස් ${streak}ක්ම එක දවසක්වත් මඟ නොහැර practice කළා. මේ විදියටම යමු! 💪`,
        ),
        en: { title: `${streak}-day streak! 🔥`, body: streak >= 7 ? 'Amazing! A whole week without missing a day. Keep it going! 💪' : `Amazing! ${plural(streak, 'day')} in a row without missing one. Keep it going! 💪` },
        surface: 'toast',
        priority: 0,
        action: route('/dashboard'),
        expires: after(now, 3 * DAY),
      };
    case 'xp_level_up':
      return { category: 'progress', push: null, surface: 'toast', priority: 0, inApp: { title: `නියමයි! දැන් ඔයා Level ${level} ⭐`, body: 'දිගටම chat කරලා ඊළඟ level එකටත් යමු.' }, en: { title: `You reached Level ${level}! ⭐`, body: 'Keep chatting with Maya to reach the next level.' }, action: route('/dashboard'), expires: after(now, 3 * DAY) };
    case 'level_complete':
      return {
        category: 'progress',
        push: p(
          `Level ${level} ඉවරයි! 🎉`,
          c.nextLevelTitle ? `නියම වැඩක්! දැන් Level ${level + 1} open, ${c.nextLevelTitle} ගැන කතා කරමු.` : `නියම වැඩක්! දැන් Level ${level + 1} open.`,
          '/roadmap',
        ),
        en: { title: `Level ${level} done! 🎉`, body: c.nextLevelTitle ? `Great work! Level ${level + 1} is open, so let's talk about ${c.nextLevelTitle}.` : `Great work! Level ${level + 1} is open.` },
        surface: 'toast',
        priority: 0,
        action: route('/roadmap'),
        expires: after(now, 7 * DAY),
      };
    case 'level2_preview':
      return {
        category: 'offers',
        push: null,
        surface: 'foryou',
        priority: 20,
        inApp: { title: 'Level 2 lock වෙලා 🔒', body: c.nextLevelTitle ? `${c.nextLevelTitle} practice කරන්න Premium ගන්න.` : 'දිගටම යන්න Premium ගන්න.' },
        en: { title: 'Level 2 is locked 🔒', body: c.nextLevelTitle ? `Go Premium to practise ${c.nextLevelTitle}.` : 'Go Premium to keep going.' },
        cta: 'See Premium',
        action: PREMIUM,
        expires: after(now, 7 * DAY),
      };
    case 'hints_low':
      return { category: 'transactional', push: null, surface: 'foryou', priority: 20, inApp: { title: `ඔයාට ඉතුරු hints ${c.hintsLeft ?? 0}ක් විතරයි`, body: 'ඕනම වෙලාවක තව hints ගන්න පුළුවන්. ගත්ත hints වලට expiry එකක් නැහැ.' }, en: { title: `Only ${c.hintsLeft ?? 0} hints left`, body: 'Top up any time. Bought hints never expire.' }, cta: 'Get hints', action: HINTS, expires: after(now, 7 * DAY) };
    case 'out_of_hints':
      return { category: 'offers', push: null, surface: 'bell', priority: 0, inApp: { title: 'තව hints ඕනෙද? 💡', body: `Premium එකේ මාසෙකට hints ${c.hintsPerMonth ?? 0}ක් තියෙනවා.` }, en: { title: 'Need more hints?', body: `Premium includes ${c.hintsPerMonth ?? 0} a month.` }, action: PREMIUM, expires: after(now, 3 * DAY) };
    case 'welcome_premium':
      return { category: 'transactional', push: null, surface: 'foryou', priority: 40, inApp: { title: 'Premium එකට සාදරයෙන් පිළිගන්නවා 👑', body: 'තව talk time සහ hints unlock වුණා. මොනවද තියෙන්නේ කියලා බලන්න.' }, en: { title: 'Welcome to Premium 👑', body: "More talk time and hints are unlocked. See what's included." }, cta: 'See', action: route('/account'), expires: null };
    case 'payment_failed':
      return {
        category: 'transactional',
        push: p('ඔයාගේ Premium payment එක fail වුණා ⚠️', 'Premium දිගටම use කරන්න card එක check කරලා ආයෙත් pay කරන්න.'),
        en: { title: "Your Premium payment didn't go through ⚠️", body: 'Check your card and pay again to keep using Premium.' },
        surface: 'urgent',
        priority: 100,
        cta: 'Pay now',
        action: { kind: 'pay' },
        payload: { secondary: { kind: 'change_card', label: 'Change card' } },
        expires: null,
      };
    case 'back_on_starter':
      return { category: 'transactional', push: null, surface: 'foryou', priority: 20, inApp: { title: 'ඔයා දැන් Starter එකේ', body: 'ඔයාගේ Premium ඉවර වුණා. Starter එකෙන් හැමදාම practice කරන්න පුළුවන්.' }, en: { title: "You're on Starter now", body: 'Your Premium has ended. You can keep practising every day on Starter.' }, cta: 'See Premium', action: PREMIUM, expires: after(now, 7 * DAY) };
    case 'premium_ending':
      return {
        category: 'transactional',
        push: p('ඔයාගේ Premium දවස් 2කින් ඉවරයි', 'ඊට පස්සේ ඔයා Starter එකට මාරු වෙනවා. Premium දිගටම ඕනේ නම් tap කරන්න.'),
        en: { title: 'Your Premium ends in 2 days', body: "After that you'll move to Starter. Tap if you'd like to keep Premium." },
        surface: 'bell',
        priority: 0,
        action: PREMIUM,
        expires: c.endsAt ? new Date(c.endsAt) : after(now, 2 * DAY),
      };
    case 'intro_ending':
      return {
        category: 'transactional',
        push: p('ඔයාගේ intro price එක තව දවස් 5කින් ඉවරයි', `${c.date ?? ''} ඉඳන් Premium මාසෙකට ${c.price ?? ''}. විස්තර බලන්න tap කරන්න.`, '/account'),
        en: { title: 'Your intro price ends in 5 days', body: `From ${c.date ?? ''}, Premium is ${c.price ?? ''} a month. Tap to see the details.` },
        surface: 'bell',
        priority: 0,
        action: route('/account'),
        expires: null,
      };
    case 'first_call_nudge':
      return { category: 'reminders', push: p('මායා ඔයා එනකම් බලාගෙන ඉන්නවා 👋', 'පළවෙනි chat එකට විනාඩි 2ක් ඇති. අපි පටන් ගමුද? 😊'), en: { title: 'Maya is waiting for you 👋', body: 'Your first chat takes just 2 minutes. Shall we start? 😊' }, surface: 'bell', priority: 0, action: route('/dashboard'), expires: after(now, DAY) };
    case 'day2_nudge':
      return { category: 'reminders', push: p('අද ඔයාගේ දෙවෙනි දවස! ✨', 'ඊයේ නියමෙට පටන් ගත්තා. අදත් මායා එක්ක පොඩි chat එකක් කරමුද? 😊'), en: { title: "It's your second day! ✨", body: 'You made a great start yesterday. Fancy another quick chat with Maya today? 😊' }, surface: 'bell', priority: 0, action: route('/dashboard'), expires: nextMidnight(now) };
    case 'day3_nudge':
      return { category: 'reminders', push: p('තුන්වෙනි chat එකට ready ද? 💬', 'හැමදාම පොඩි chat එකක් කළොත් confidence එක ටිකෙන් ටික එනවා. අද එකක් කරමුද? 😊'), en: { title: 'Ready for your third chat? 💬', body: 'A short chat every day builds your confidence bit by bit. One today? 😊' }, surface: 'bell', priority: 0, action: route('/dashboard'), expires: nextMidnight(now) };
    case 'minutes_back':
      return { category: 'reminders', push: p('ඔයාගේ talk time එක ආයෙත් ready! ⏰', `අද ආයෙත් විනාඩි ${c.minutes ?? 0}ක් තියෙනවා. ඊයේ නැවැත්තූ තැනින්ම පටන් ගමුද?`), en: { title: 'Your talk time is back! ⏰', body: `You have ${plural(c.minutes ?? 0, 'minute')} again today. Shall we pick up where you left off?` }, surface: 'bell', priority: 0, action: route('/dashboard'), expires: colomboAt(now, '12:00') };
    case 'week_away':
      return { category: 'reminders', push: p('සතියක් ගෙවිලා ගියා නේද? 🌱', 'මායා තාමත් ඔයා එනකම් බලාගෙන ඉන්නවා. අද විනාඩි 5ක chat එකකින් ආයෙත් පටන් ගමුද?'), en: { title: "It's been a week, hasn't it? 🌱", body: 'Maya is still here for you. Start again with a 5-minute chat today?' }, surface: 'bell', priority: 0, action: route('/dashboard'), expires: after(now, 3 * DAY) };
    case 'new_conversations':
      return { category: 'progress', push: p(c.title ?? '', c.body ?? '', '/roadmap'), en: { title: c.title ?? '', body: c.body ?? '' }, surface: 'foryou', priority: 10, cta: 'Try one now', action: route('/roadmap'), expires: after(now, 7 * DAY) };
    case 'maintenance':
      return { category: 'transactional', push: p(c.title ?? '', c.body ?? ''), en: { title: c.title ?? '', body: c.body ?? '' }, surface: 'urgent', priority: 90, action: null, expires: c.endsAt ? new Date(c.endsAt) : after(now, DAY) };
    case 'upgrade_minutes':
      return { category: 'offers', push: p('ඔයා හැමදාම practice කරනවා 💪', `Premium ගත්තොත් විනාඩි ${c.minutes ?? 0} limit එක ගැන හිතන්නවත් ඕනේ නැහැ.`), en: { title: 'You practise every day 💪', body: `With Premium you won't need to think about the ${c.minutes ?? 0}-minute limit.` }, surface: 'bell', priority: 0, action: PREMIUM, expires: after(now, 3 * DAY) };
    case 'upgrade_intro':
      return { category: 'offers', push: p('Intro price එක තාම තියෙනවා ⏳', `Premium පළවෙනි මාසෙට ${c.introPrice ?? ''}. විස්තර බලන්න tap කරන්න.`), en: { title: 'The intro price is still on ⏳', body: `Premium is ${c.introPrice ?? ''} for your first month. Tap to see the details.` }, surface: 'bell', priority: 0, action: PREMIUM, expires: after(now, 3 * DAY) };
  }
}

export function catalogueEntry(type: CatalogueType, ctx: CatalogueCtx, now: Date, lang: Lang = 'si'): CatalogueEntry {
  const r = row(type, ctx, now);
  const sinhala = r.inApp ?? { title: r.push?.title ?? '', body: r.push?.body ?? '' };
  const text = lang === 'en' ? r.en : sinhala;
  return {
    category: r.category,
    push: r.push && { ...r.push, title: text.title, body: text.body },
    inApp: {
      surface: r.surface,
      priority: r.priority,
      title: text.title,
      body: text.body,
      cta: r.cta ?? null,
      action: r.action,
      payload: r.payload ?? null,
    },
    inboxExpiresAt: r.expires,
    pushExpiresAt: r.expires ?? after(now, PUSH_TTL_UNTIL_FIXED),
  };
}
