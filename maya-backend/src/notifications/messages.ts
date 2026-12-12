import type { DailyNudge } from './practice.js';
import type { PushMessage } from './senders/push-sender.js';

/** Wording for the automatic notifications. English only for now; never names Google or Gemini. */

export type NudgeType = DailyNudge;

/** A nudge type is not repeated within this many hours (one a day, sent at the learner's hour). */
export const NUDGE_COOLDOWN_HOURS = 20;
export const WEEKLY_COOLDOWN_HOURS = 6 * 24;

const DEFAULT_DAILY_GOAL = 10;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function nudgeMessage(type: NudgeType, ctx: { dailyGoal: number; streak: number }): PushMessage {
  switch (type) {
    case 'daily_reminder': {
      const goal = ctx.dailyGoal > 0 ? Math.floor(ctx.dailyGoal) : DEFAULT_DAILY_GOAL;
      return {
        title: 'Time to practise with Maya',
        body: `Your ${goal}-minute practice is waiting. One chat today keeps you improving.`,
        link: '/dashboard',
      };
    }
    case 'streak_risk':
      return {
        title: `Keep your ${ctx.streak}-day streak`,
        body: `You've practised ${ctx.streak} days in a row. One quick chat today keeps it going.`,
        link: '/dashboard',
      };
    case 'winback_3d':
      return {
        title: 'Maya misses you',
        body: "It's been 3 days. A 2-minute chat today keeps your English fresh.",
        link: '/dashboard',
      };
  }
}

export function weeklySummaryMessage(week: { minutes: number; days: number }): PushMessage {
  const minutes = Math.floor(week.minutes);
  if (minutes <= 0) {
    return {
      title: 'A new week with Maya',
      body: 'No practice this week yet. A short chat today is a great restart.',
      link: '/dashboard',
    };
  }
  return {
    title: 'Your week with Maya',
    body: `You practised ${plural(minutes, 'minute')} on ${plural(week.days, 'day')} this week. Nice work. Ready for next week?`,
    link: '/history',
  };
}
