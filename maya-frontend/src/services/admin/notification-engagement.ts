/** Analytics › Notifications: what GET /v1/admin/notifications/engagement returns. */

export type EngagementPeriod = 7 | 30 | 90;

export interface EngagementCounts {
  sent: number;
  opened: number;
  /** Opened, then started a conversation within 24 hours. */
  practised: number;
}

export interface EngagementLearners {
  learnersReached: number;
  learnersOpened: number;
  learnersPractised: number;
}

export interface EngagementMessage extends EngagementCounts, EngagementLearners {
  key: string;
  label: string;
  kind: 'automatic' | 'yours' | 'scheduled';
}

export interface Engagement {
  days: number;
  totals: EngagementCounts & EngagementLearners;
  holdout: { sent: number; sentPractised: number; held: number; heldPractised: number };
  daily: (EngagementCounts & { day: string })[];
  byChannel: (EngagementCounts & { channel: string })[];
  byMessage: EngagementMessage[];
}

/** Below this many sends a message's rates are luck, not a result. */
export const MIN_SENDS = 20;

export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

export type RankedMessage = EngagementMessage & { openRate: number; practiseRate: number; fewSends: boolean };

/** Best first: share of sends that led to a conversation, then open rate. Few-send messages last. */
export function rankMessages(list: EngagementMessage[]): RankedMessage[] {
  return list
    .map((m) => ({ ...m, openRate: pct(m.opened, m.sent), practiseRate: pct(m.practised, m.sent), fewSends: m.sent < MIN_SENDS }))
    .sort((a, b) => {
      if (a.fewSends !== b.fewSends) return a.fewSends ? 1 : -1;
      const pa = a.sent ? a.practised / a.sent : 0;
      const pb = b.sent ? b.practised / b.sent : 0;
      if (pb !== pa) return pb - pa;
      const oa = a.sent ? a.opened / a.sent : 0;
      const ob = b.sent ? b.opened / b.sent : 0;
      return ob - oa || b.sent - a.sent;
    });
}

/** Learners who practised within 24 hours: with the message vs held back from it. */
export function holdoutComparison(h: Engagement['holdout']): { withPct: number; withoutPct: number; points: number } | null {
  if (h.held < MIN_SENDS || h.sent === 0) return null;
  const withPct = pct(h.sentPractised, h.sent);
  const withoutPct = pct(h.heldPractised, h.held);
  return { withPct, withoutPct, points: withPct - withoutPct };
}

export const CHANNEL_NAME: Record<string, string> = { push: 'Push', in_app: 'In the app', sms: 'SMS' };
