import { describe, expect, it } from 'vitest';
import { weekDots, weekRangeLabel, weekTitle } from './week-dots';

describe('weekDots', () => {
  it("marks the practised days Monday to Sunday of the week ending on 'to'", () => {
    const dots = weekDots(['2026-12-07', '2026-12-08', '2026-12-10'], '2026-12-13');
    expect(dots.map((d) => d.label)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S']);
    expect(dots.map((d) => d.done)).toEqual([true, true, false, true, false, false, false]);
  });

  it('ignores dates outside the week', () => {
    const dots = weekDots(['2026-12-06', '2026-12-14', '2026-12-13'], '2026-12-13');
    expect(dots.map((d) => d.done)).toEqual([false, false, false, false, false, false, true]);
  });

  it('a week that ends midweek still runs Monday to Sunday of that week', () => {
    const dots = weekDots(['2026-12-09'], '2026-12-10');
    expect(dots.map((d) => d.done)).toEqual([false, false, true, false, false, false, false]);
  });
});

describe('weekRangeLabel', () => {
  it('one month', () => expect(weekRangeLabel('2026-12-07', '2026-12-13')).toBe('7 to 13 Dec'));
  it('across months', () => expect(weekRangeLabel('2026-11-30', '2026-12-06')).toBe('30 Nov to 6 Dec'));
});

describe('weekTitle', () => {
  it('highlights the days practised', () => expect(weekTitle(4)).toEqual({ lead: 'You practised ', highlight: '4 days' }));
  it('one day is singular', () => expect(weekTitle(1)).toEqual({ lead: 'You practised ', highlight: '1 day' }));
  it('no days falls back to the plain title', () => expect(weekTitle(0)).toEqual({ lead: 'Your week with Maya', highlight: '' }));
});
