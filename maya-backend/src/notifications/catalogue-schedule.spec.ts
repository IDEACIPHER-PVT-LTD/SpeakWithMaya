import { describe, expect, it } from 'vitest';
import { dueCatalogueRows, type LearnerFacts } from './catalogue-schedule.js';

const at = (iso: string) => new Date(iso);
const s = (iso: string, minutes = 3) => ({ startTime: at(iso), durationSeconds: minutes * 60 });

function facts(over: Partial<LearnerFacts> = {}): LearnerFacts {
  return {
    now: at('2026-12-13T18:00:00+05:30'),
    reminderHour: 18,
    sessions: [],
    signupAt: at('2026-11-01T10:00:00+05:30'),
    tier: 'starter',
    planStatus: 'active',
    periodEnd: null,
    sub: null,
    remindersOn: true,
    offersOn: true,
    offerViewedAt: null,
    ...over,
  };
}
const types = (f: LearnerFacts) => dueCatalogueRows(f).map((r) => r.type);

describe('dueCatalogueRows: getting started', () => {
  it('first call nudge: 2 h after sign-up with no call yet', () => {
    expect(types(facts({ now: at('2026-12-13T12:10:00+05:30'), signupAt: at('2026-12-13T10:00:00+05:30') }))).toContain('first_call_nudge');
    expect(types(facts({ now: at('2026-12-13T11:30:00+05:30'), signupAt: at('2026-12-13T10:00:00+05:30') }))).not.toContain('first_call_nudge');
    expect(
      types(facts({ now: at('2026-12-13T12:10:00+05:30'), signupAt: at('2026-12-13T10:00:00+05:30'), sessions: [s('2026-12-13T10:30:00+05:30')] })),
    ).not.toContain('first_call_nudge');
  });

  it('day 2: practised on the sign-up day, not yet today, at the reminder hour', () => {
    const f = facts({ signupAt: at('2026-12-12T09:00:00+05:30'), sessions: [s('2026-12-12T10:00:00+05:30')] });
    expect(types(f)).toEqual(['day2_nudge']);
    expect(types({ ...f, now: at('2026-12-13T17:00:00+05:30') })).toEqual([]);
    expect(types({ ...f, sessions: [...f.sessions, s('2026-12-13T09:00:00+05:30')] })).toEqual([]);
  });

  it('day 3: fewer than 2 calls in total', () => {
    const f = facts({ signupAt: at('2026-12-11T09:00:00+05:30'), sessions: [s('2026-12-11T10:00:00+05:30')] });
    expect(types(f)).toEqual(['day3_nudge']);
    expect(types({ ...f, sessions: [s('2026-12-11T10:00:00+05:30'), s('2026-12-12T10:00:00+05:30')] })).toEqual([]);
  });

  it('getting-started nudges respect the reminders switch', () => {
    expect(types(facts({ signupAt: at('2026-12-11T09:00:00+05:30'), remindersOn: false }))).toEqual([]);
  });
});

describe('dueCatalogueRows: habit and coming back', () => {
  it('minutes are back: 08:00, Starter who used all 5 minutes yesterday', () => {
    const f = facts({ now: at('2026-12-13T08:00:00+05:30'), sessions: [s('2026-12-12T10:00:00+05:30', 5)] });
    expect(types(f)).toEqual(['minutes_back']);
    expect(types({ ...f, sessions: [s('2026-12-12T10:00:00+05:30', 4)] })).toEqual([]);
    expect(types({ ...f, tier: 'premium' })).toEqual([]);
  });

  it('minutes are back: waits until rolling periodEnd (minutes_reset_at) and uses profile allowanceMinutes', () => {
    const base = {
      sessions: [s('2026-12-12T18:50:00+05:30', 3)],
      allowanceMinutes: 3,
      periodEnd: at('2026-12-13T18:53:00+05:30'),
    };
    expect(types(facts({ ...base, now: at('2026-12-13T08:00:00+05:30') }))).toEqual([]);
    expect(dueCatalogueRows(facts({ ...base, now: at('2026-12-13T19:00:00+05:30') }))).toEqual([
      { type: 'minutes_back', ctx: { minutes: 3 }, key: 'minutes_back:2026-12-13' },
    ]);
  });

  it('a week away: exactly 7 days since the last practice, at the reminder hour', () => {
    expect(types(facts({ sessions: [s('2026-12-06T10:00:00+05:30')] }))).toEqual(['week_away']);
    expect(types(facts({ sessions: [s('2026-12-05T10:00:00+05:30')] }))).toEqual([]);
  });
});

describe('dueCatalogueRows: billing (10:00, always)', () => {
  const ten = at('2026-12-13T10:00:00+05:30');
  it('Premium ending: cancelled Premium whose period ends in 2 days', () => {
    const f = facts({ now: ten, tier: 'premium', planStatus: 'canceled', periodEnd: at('2026-12-15T09:00:00+05:30'), remindersOn: false });
    expect(dueCatalogueRows(f)).toEqual([{ type: 'premium_ending', ctx: { endsAt: '2026-12-15T03:30:00.000Z' }, key: 'premium_ending:2026-12-15' }]);
    expect(types({ ...f, planStatus: 'active' })).toEqual([]);
  });

  it('intro price ending: 5 days before the first full-price charge', () => {
    const sub = { status: 'ACTIVE', introCyclesRemaining: 0, installmentsPaid: 1, nextBillingDate: '2026-12-18' };
    const f = facts({ now: ten, tier: 'premium', sub, remindersOn: false });
    expect(dueCatalogueRows(f, { introMonths: 1 })).toEqual([{ type: 'intro_ending', ctx: { date: '18 Dec', chargeOn: '2026-12-18' }, key: 'intro_ending:2026-12-18' }]);
    expect(dueCatalogueRows({ ...f, sub: { ...sub, installmentsPaid: 2 } }, { introMonths: 1 })).toEqual([]);
  });
});

describe('dueCatalogueRows: upgrade nudges (Starter, offers on)', () => {
  const busy = ['09', '10', '12'].map((d) => s(`2026-12-${d}T10:00:00+05:30`, 5));
  it('used all minutes on 3 of the last 5 days', () => {
    expect(types(facts({ sessions: busy }))).toEqual(['upgrade_minutes']);
    expect(types(facts({ sessions: busy, tier: 'premium' }))).toEqual([]);
    expect(types(facts({ sessions: busy, offersOn: false }))).toEqual([]);
  });

  it('viewed the intro offer 3 days ago without buying', () => {
    expect(types(facts({ offerViewedAt: at('2026-12-10T15:00:00+05:30') }))).toEqual(['upgrade_intro']);
    expect(types(facts({ offerViewedAt: at('2026-12-11T15:00:00+05:30') }))).toEqual([]);
  });
});
