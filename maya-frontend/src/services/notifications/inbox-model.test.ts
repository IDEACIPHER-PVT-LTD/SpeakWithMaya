import { describe, expect, it } from 'vitest';
import { bellGroups, isCallRoute, isVisible, stripItems, timeLabel, unreadCount, type InboxItem } from './inbox-model';

const NOW = new Date('2026-12-13T05:00:00Z');
let n = 0;
function item(over: Partial<InboxItem> = {}): InboxItem {
  n++;
  return {
    id: `i${n}`,
    type: 'weekly_report',
    surface: 'foryou',
    priority: 30,
    title: 't',
    body: 'b',
    cta: null,
    action: null,
    payload: null,
    createdAt: new Date(NOW.getTime() - n * 60_000).toISOString(),
    expiresAt: null,
    read: false,
    dismissed: false,
    ...over,
  };
}

describe('inbox model', () => {
  it('stripItems puts urgent first and caps at 3', () => {
    const urgent = item({ surface: 'urgent', priority: 100, type: 'payment_failed' });
    const f = [item({ priority: 10 }), item({ priority: 40 }), item({ priority: 30 }), item({ priority: 20 })];
    const out = stripItems([...f, urgent], NOW);
    expect(out.map((i) => i.id)).toEqual([urgent.id, f[1].id, f[2].id]);
  });

  it('stripItems orders equal priority newest first', () => {
    const older = item({ createdAt: '2026-12-12T00:00:00Z' });
    const newer = item({ createdAt: '2026-12-13T00:00:00Z' });
    expect(stripItems([older, newer], NOW).map((i) => i.id)).toEqual([newer.id, older.id]);
  });

  it('stripItems leaves out dismissed, read foryou, bell, toast and expired items', () => {
    const items = [
      item({ dismissed: true }),
      item({ read: true }),
      item({ surface: 'bell' }),
      item({ surface: 'toast' }),
      item({ expiresAt: '2026-12-13T04:00:00Z' }),
      item({ surface: 'urgent', expiresAt: '2026-12-13T04:59:59Z' }),
    ];
    expect(stripItems(items, NOW)).toEqual([]);
  });

  it('a read urgent item stays in the strip until resolved', () => {
    const urgent = item({ surface: 'urgent', read: true });
    expect(stripItems([urgent], NOW)).toEqual([urgent]);
  });

  it('unreadCount ignores expired items', () => {
    expect(unreadCount([item(), item({ read: true }), item({ expiresAt: '2026-12-13T04:00:00Z' })], NOW)).toBe(1);
    expect(isVisible(item({ expiresAt: '2026-12-13T06:00:00Z' }), NOW)).toBe(true);
  });

  it('bellGroups splits on the Colombo day', () => {
    const late = item({ createdAt: '2026-12-12T19:00:00Z' }); // 00:30 on the 13th in Colombo
    const before = item({ createdAt: '2026-12-12T18:00:00Z' }); // 23:30 on the 12th in Colombo
    const gone = item({ createdAt: '2026-12-13T01:00:00Z', expiresAt: '2026-12-13T02:00:00Z' });
    expect(bellGroups([late, before, gone], NOW)).toEqual([
      { label: 'Today', items: [late] },
      { label: 'Earlier', items: [before] },
    ]);
    expect(bellGroups([before], NOW)).toEqual([{ label: 'Earlier', items: [before] }]);
  });

  it('isCallRoute', () => {
    expect(isCallRoute('/call')).toBe(true);
    expect(isCallRoute('/call/complete')).toBe(true);
    expect(isCallRoute('/onboarding/call')).toBe(true);
    expect(isCallRoute('/dashboard')).toBe(false);
    expect(isCallRoute('/callback')).toBe(false);
  });

  it('timeLabel: time today, weekday this week, date before that (Colombo)', () => {
    expect(timeLabel('2026-12-13T03:45:00Z', NOW)).toBe('9:15 AM');
    expect(timeLabel('2026-12-12T19:00:00Z', NOW)).toBe('12:30 AM');
    expect(timeLabel('2026-12-12T10:00:00Z', NOW)).toBe('Sat');
    expect(timeLabel('2026-12-05T10:00:00Z', NOW)).toBe('5 Dec');
  });
});
