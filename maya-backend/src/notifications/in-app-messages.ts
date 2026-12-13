import type { InboxAction, Surface } from './inbox-store.js';
import { nudgeMessage, type Lang } from './messages.js';
import type { CatalogueType } from './catalogue.js';

/**
 * In-app message text, in the learner's language (Admin › Notifications sets which), reusing the
 * push texts so the two never drift apart. The weekly report card is English for everyone.
 */

export interface WeekStats {
  days: number;
  minutes: number;
  xp: number;
  /** YYYY-MM-DD, Asia/Colombo. */
  practisedDays: string[];
  from: string;
  to: string;
}

export type InAppType = 'daily_reminder' | 'streak_risk' | 'winback_3d' | 'weekly_report' | 'admin_test' | 'admin_custom' | CatalogueType;

export interface InAppContent {
  surface: Surface;
  priority: number;
  title: string;
  body: string;
  cta: string | null;
  action: InboxAction | null;
  payload: Record<string, unknown> | null;
}

/** Strip order: urgent (Part B) above the weekly card above everything else. */
const PRIORITY = { urgent: 100, weekly: 30, bell: 0 } as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function inAppMessage(type: Exclude<InAppType, CatalogueType>, ctx: { streak: number; daysAway: number; week?: WeekStats; title?: string; body?: string; link?: string }, lang: Lang = 'si'): InAppContent {
  switch (type) {
    case 'daily_reminder':
    case 'streak_risk':
    case 'winback_3d': {
      const m = nudgeMessage(type, ctx, lang);
      return {
        surface: 'bell',
        priority: PRIORITY.bell,
        title: m.title,
        body: m.body,
        cta: null,
        action: { kind: 'route', target: '/dashboard' },
        payload: null,
      };
    }
    case 'weekly_report': {
      const week = ctx.week;
      const minutes = Math.floor(week?.minutes ?? 0);
      if (!week || minutes <= 0) {
        // No Home card: the hero's own start button is right there.
        return { surface: 'bell', priority: PRIORITY.bell, title: 'Your week with Maya', body: 'No chats yet this week.', cta: null, action: null, payload: null };
      }
      const parts = [plural(week.days, 'day'), plural(minutes, 'minute')];
      if (week.xp > 0) parts.push(`+${week.xp} XP`);
      return {
        surface: 'foryou',
        priority: PRIORITY.weekly,
        title: 'Your week with Maya',
        body: parts.join(' · '),
        cta: 'View',
        action: { kind: 'week' },
        payload: { ...week },
      };
    }
    case 'admin_custom':
      // A custom message from Admin › Notifications, shown exactly as typed.
      return {
        surface: 'foryou',
        priority: 10,
        title: ctx.title ?? '',
        body: ctx.body ?? '',
        cta: ctx.link ? 'Open' : null,
        action: ctx.link ? { kind: 'route', target: ctx.link } : null,
        payload: null,
      };
    case 'admin_test':
      return { surface: 'toast', priority: PRIORITY.bell, title: 'Test notification', body: 'මේ test එකක්.', cta: null, action: null, payload: null };
  }
}
