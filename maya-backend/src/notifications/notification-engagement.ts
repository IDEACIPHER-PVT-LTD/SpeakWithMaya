import { BadRequestException, InternalServerErrorException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { textLabel } from './notification-texts.js';
import { colomboClock } from './recurring-schedule.js';

/**
 * Notification engagement for the admin Analytics dashboard: how many notifications reached
 * real learners, how many were opened, and how many openings were followed by a conversation
 * within 24 hours. Counted by the database (migration 045); this shapes it for the page.
 */

export const ENGAGEMENT_PERIODS = [7, 30, 90] as const;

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
  /** automatic: from the catalogue; yours: a message you sent; scheduled: your automatic message. */
  kind: 'automatic' | 'yours' | 'scheduled';
}

export interface Engagement {
  days: number;
  totals: EngagementCounts & EngagementLearners;
  /** Learners held back from a message vs those who got it: how many practised within 24 hours of it. */
  holdout: { sent: number; sentPractised: number; held: number; heldPractised: number };
  daily: Array<EngagementCounts & { day: string }>;
  byChannel: Array<EngagementCounts & { channel: string }>;
  byMessage: EngagementMessage[];
}

const OTHER_LABELS: Record<string, string> = {
  weekly_report: 'Weekly report',
  premium_offer: 'After-chat Premium offer',
  daily_reminder: 'Daily reminder',
  streak_risk: 'Streak at risk',
  winback_3d: 'Come back (3 days away)',
};

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const counts = (r: any): EngagementCounts => ({ sent: n(r?.sent), opened: n(r?.opened), practised: n(r?.practised) });
const learners = (r: any): EngagementLearners => ({
  learnersReached: n(r?.learnersReached),
  learnersOpened: n(r?.learnersOpened),
  learnersPractised: n(r?.learnersPractised),
});

function humanize(type: string): string {
  const s = type.replace(/_/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Message';
}

function messageLabel(type: string): string {
  return textLabel(type) ?? OTHER_LABELS[type] ?? humanize(type);
}

/** The last `days` Colombo dates, oldest first, ending today. */
function periodDays(days: number, now: Date): string[] {
  const today = colomboClock(now).date;
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

export function shapeEngagement(raw: any, days: number, now: Date): Engagement {
  const daily = new Map<string, EngagementCounts>();
  for (const d of raw?.daily ?? []) daily.set(String(d.day).slice(0, 10), counts(d));
  const h = raw?.holdout;
  return {
    days,
    totals: { ...counts(raw?.totals), ...learners(raw?.totals) },
    holdout: { sent: n(h?.sent), sentPractised: n(h?.sentPractised), held: n(h?.held), heldPractised: n(h?.heldPractised) },
    daily: periodDays(days, now).map((day) => ({ day, ...(daily.get(day) ?? { sent: 0, opened: 0, practised: 0 }) })),
    byChannel: (raw?.byChannel ?? []).map((c: any) => ({ channel: String(c.channel), ...counts(c) })),
    byMessage: (raw?.byMessage ?? []).map((m: any): EngagementMessage => {
      const key = String(m.key);
      const kind = key.startsWith('recurring:') ? 'scheduled' : m.type === 'admin_custom' ? 'yours' : 'automatic';
      const label = kind === 'automatic' ? messageLabel(String(m.type ?? key)) : (m.title as string | null) || 'Your message';
      return { key, label, kind, ...counts(m), ...learners(m) };
    }),
  };
}

type TestAccount = { id?: string; phoneNumber?: string };

/** Hand-added test accounts have ids like `test_…`; they are matched by phone instead. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class NotificationEngagementService {
  private readonly logger = new Logger('NotificationEngagement');

  constructor(
    private readonly db: Pick<SupabaseClient, 'rpc'>,
    private readonly testAccounts: () => Promise<TestAccount[]>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async get(days: number): Promise<Engagement> {
    if (!(ENGAGEMENT_PERIODS as readonly number[]).includes(days)) {
      throw new BadRequestException(`Pick a period of ${ENGAGEMENT_PERIODS.join(', ')} days.`);
    }
    const accounts = await this.testAccounts().catch(() => [] as TestAccount[]);
    const { data, error } = await this.db.rpc('admin_notification_engagement', {
      period_days: days,
      test_ids: accounts.map((t) => t.id ?? '').filter((id) => UUID.test(id)),
      test_phones: accounts.map((t) => (t.phoneNumber ?? '').replace(/\D/g, '')).filter(Boolean),
    });
    if (error) {
      this.logger.warn(`admin_notification_engagement failed: ${(error as any).code ?? ''} ${(error as any).message ?? error}`);
      const missing = (error as any).code === 'PGRST202' || /function/i.test(String((error as any).message));
      throw new InternalServerErrorException(
        missing ? 'Notification engagement needs migration 045_notification_engagement.sql.' : 'Could not load notification engagement.',
      );
    }
    return shapeEngagement(data, days, this.now());
  }
}
