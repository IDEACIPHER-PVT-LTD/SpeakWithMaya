import { colomboDate, type DailyNudge } from './practice.js';
import type { PushMessage } from './senders/push-sender.js';

/**
 * Wording for the automatic notifications, in Maya's voice: a friendly English-speaking companion,
 * never a reminder system. Texts are the approved ones from the Phase 2 alignment spec; only the
 * numbers are filled in, always from the learner's real activity. Never names Google or Gemini.
 */

export type NudgeType = DailyNudge;
export type Lang = 'en' | 'si';

/** A nudge type is not repeated within this many hours (one a day, sent at the learner's hour). */
export const NUDGE_COOLDOWN_HOURS = 20;
export const WEEKLY_COOLDOWN_HOURS = 6 * 24;

/** Sinhala is the default; English for learners whose first language is English or Tamil. */
export function languageOf(native: string | null | undefined): Lang {
  return native === 'english' || native === 'tamil' ? 'en' : 'si';
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function nudgeMessage(type: NudgeType, ctx: { streak: number; daysAway: number }, lang: Lang): PushMessage {
  const link = '/dashboard';
  const { streak, daysAway } = ctx;
  if (lang === 'si') {
    switch (type) {
      case 'daily_reminder':
        return {
          title: 'අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀',
          body: 'මායා එක්ක පොඩි chat එකක් කරමුද? විනාඩි කිහිපයක් English කතා කරමු! 😊',
          link,
        };
      case 'streak_risk':
        return {
          title: `ඔයාගේ දවස් ${streak}ක streak එක නැති කරගන්න එපා! 🔥`,
          body: `දවස් ${streak}ක් දිගටම practice කළා! අද පොඩි chat එකක් කරලා streak එක දිගටම තියාගමුද?`,
          link,
        };
      case 'winback_3d':
        return {
          title: 'මායාට ඔයාව මතක් වුණා 🥺',
          body: `අපි chat කරලා දැන් දවස් ${daysAway}ක් වෙනවා නේද? අද විනාඩි 2ක පොඩි chat එකකින් ආයෙත් පටන් ගමුද? ❤️`,
          link,
        };
    }
  }
  switch (type) {
    case 'daily_reminder':
      return {
        title: "Haven't chatted with Maya yet today? 👀",
        body: "How about a quick chat? Let's speak a little English together! 😊",
        link,
      };
    case 'streak_risk':
      return {
        title: `Don't lose your ${streak}-day streak! 🔥`,
        body: `${streak} days of practice in a row! Want to keep it going with a quick chat with Maya today?`,
        link,
      };
    case 'winback_3d':
      return {
        title: 'Maya was thinking of you 🥺',
        body: `It's been ${plural(daysAway, 'day')} since we last chatted, hasn't it? Let's pick it up again with just 2 minutes today ❤️`,
        link,
      };
  }
}

export function weeklySummaryMessage(week: { minutes: number; days: number }, lang: Lang): PushMessage {
  const minutes = Math.floor(week.minutes);
  const days = week.days;
  if (minutes <= 0) {
    return lang === 'si'
      ? {
          title: 'මේ සතියේ අපි ආයෙත් පටන් ගමුද? ✨',
          body: 'මේ සතියේ තාම chat එකක් දැම්මේ නැහැ නේද? කමක් නෑ! අද මායා එක්ක පොඩි කතාවකින් පටන් ගමු. ❤️',
          link: '/dashboard',
        }
      : {
          title: 'Shall we start fresh this week? ✨',
          body: "No chats with Maya yet this week? That's okay! Let's start with a little chat today ❤️",
          link: '/dashboard',
        };
  }
  return lang === 'si'
    ? {
        title: 'මේ සතියේ ඔයා නියමෙට practice කළා! 🎉',
        body: `දවස් ${days}ක්, විනාඩි ${minutes}ක්! ලබන සතියෙත් මේ විදියටම යමු! 💪`,
        link: '/history',
      }
    : {
        title: 'You did great this week! 🎉',
        body: `${plural(days, 'day')}, ${plural(minutes, 'minute')}! You practised really well this week. Let's keep it going next week! 💪`,
        link: '/history',
      };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The next midnight in Asia/Colombo (UTC+05:30, no daylight saving) after `now`. */
function nextColomboMidnight(now: Date): Date {
  const today = colomboDate(now);
  return new Date(Date.parse(`${today}T00:00:00+05:30`) + DAY);
}

/** When a notification stops being worth showing; after this it is not sent and the device drops it. */
export function expiryFor(type: string, now: Date): Date {
  switch (type) {
    case 'daily_reminder':
    case 'streak_risk':
      return nextColomboMidnight(now);
    case 'winback_3d':
      return new Date(now.getTime() + 2 * DAY);
    case 'weekly_summary':
      return new Date(now.getTime() + 7 * DAY);
    case 'admin_test':
      return new Date(now.getTime() + HOUR);
    default:
      return new Date(now.getTime() + DAY);
  }
}
