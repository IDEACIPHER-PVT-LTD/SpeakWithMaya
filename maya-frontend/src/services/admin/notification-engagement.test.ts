import { describe, expect, it } from 'vitest';
import { holdoutComparison, pct, rankMessages, type EngagementMessage } from './notification-engagement';

const msg = (key: string, sent: number, opened: number, practised: number): EngagementMessage => ({
  key,
  label: key,
  kind: 'automatic',
  sent,
  opened,
  practised,
  learnersReached: sent,
  learnersOpened: opened,
  learnersPractised: practised,
});

describe('pct', () => {
  it('rounds to a whole percent and gives 0 when nothing was sent', () => {
    expect(pct(1, 3)).toBe(33);
    expect(pct(2, 3)).toBe(67);
    expect(pct(5, 0)).toBe(0);
  });
});

describe('rankMessages', () => {
  it('puts the message whose openings led to the most conversations first', () => {
    const r = rankMessages([msg('a', 100, 40, 5), msg('b', 100, 20, 15), msg('c', 100, 60, 10)]);
    expect(r.map((x) => x.key)).toEqual(['b', 'c', 'a']);
  });

  it('breaks a tie on conversations by open rate', () => {
    const r = rankMessages([msg('a', 100, 20, 10), msg('b', 100, 50, 10)]);
    expect(r.map((x) => x.key)).toEqual(['b', 'a']);
  });

  it('keeps messages sent fewer than 20 times at the bottom, marked as too few to judge', () => {
    const r = rankMessages([msg('lucky', 3, 3, 3), msg('steady', 200, 60, 20)]);
    expect(r.map((x) => [x.key, x.fewSends])).toEqual([
      ['steady', false],
      ['lucky', true],
    ]);
  });

  it('gives each message its open and conversation rates', () => {
    expect(rankMessages([msg('a', 200, 50, 10)])[0]).toMatchObject({ openRate: 25, practiseRate: 5 });
  });
});

describe('holdoutComparison', () => {
  it('compares learners who got a message with those held back from it', () => {
    expect(holdoutComparison({ sent: 400, sentPractised: 120, held: 50, heldPractised: 10 })).toEqual({ withPct: 30, withoutPct: 20, points: 10 });
  });

  it('says nothing until 20 learners have been held back', () => {
    expect(holdoutComparison({ sent: 400, sentPractised: 120, held: 19, heldPractised: 10 })).toBeNull();
  });
});
