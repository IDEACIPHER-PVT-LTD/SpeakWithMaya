import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { NotificationEngagementService, shapeEngagement } from './notification-engagement.js';

// Monday 14 Dec 2026, 18:00 Colombo.
const NOW = new Date('2026-12-14T12:30:00Z');

const RAW = {
  totals: { sent: 3, opened: 2, practised: 1, learnersReached: 3, learnersOpened: 2, learnersPractised: 1 },
  holdout: { sent: 3, sentPractised: 1, held: 1, heldPractised: 1 },
  daily: [
    { day: '2026-12-12', sent: 2, opened: 2, practised: 1 },
    { day: '2026-12-13', sent: 1, opened: 0, practised: 0 },
  ],
  byChannel: [
    { channel: 'push', sent: 2, opened: 2, practised: 1 },
    { channel: 'in_app', sent: 1, opened: 0, practised: 0 },
  ],
  byMessage: [
    { key: 'streak_milestone', type: 'streak_milestone', title: null, sent: 3, opened: 2, practised: 1, learnersReached: 3, learnersOpened: 2, learnersPractised: 1 },
    { key: 'custom:s1', type: 'admin_custom', title: 'New lessons are here', sent: 1, opened: 1, practised: 0, learnersReached: 1, learnersOpened: 1, learnersPractised: 0 },
    { key: 'recurring:r1', type: 'admin_custom', title: 'Sunday tip', sent: 4, opened: 1, practised: 1, learnersReached: 2, learnersOpened: 1, learnersPractised: 1 },
    { key: 'some_new_type', type: 'some_new_type', title: null, sent: 1, opened: 0, practised: 0, learnersReached: 1, learnersOpened: 0, learnersPractised: 0 },
  ],
};

describe('shapeEngagement', () => {
  it('gives one row per Colombo day in the period, ending today, with zeros where nothing was sent', () => {
    const e = shapeEngagement(RAW, 7, NOW);
    expect(e.daily.map((d) => d.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']);
    expect(e.daily[4]).toEqual({ day: '2026-12-12', sent: 2, opened: 2, practised: 1 });
    expect(e.daily[0]).toEqual({ day: '2026-12-08', sent: 0, opened: 0, practised: 0 });
  });

  it('names automatic messages by their editor label, yours by title, and tells them apart', () => {
    const m = shapeEngagement(RAW, 7, NOW).byMessage;
    expect(m.find((x) => x.key === 'streak_milestone')).toMatchObject({ label: 'Streak milestone', kind: 'automatic' });
    expect(m.find((x) => x.key === 'custom:s1')).toMatchObject({ label: 'New lessons are here', kind: 'yours' });
    expect(m.find((x) => x.key === 'recurring:r1')).toMatchObject({ label: 'Sunday tip', kind: 'scheduled' });
    expect(m.find((x) => x.key === 'some_new_type')?.label).toBe('Some new type');
  });

  it('keeps the counts as numbers, even when the database sends them as strings', () => {
    const e = shapeEngagement({ ...RAW, totals: { ...RAW.totals, sent: '3' } }, 7, NOW);
    expect(e.totals.sent).toBe(3);
  });

  it('copes with an empty result', () => {
    const e = shapeEngagement(null, 30, NOW);
    expect(e.totals).toEqual({ sent: 0, opened: 0, practised: 0, learnersReached: 0, learnersOpened: 0, learnersPractised: 0 });
    expect(e.daily).toHaveLength(30);
    expect(e.byMessage).toEqual([]);
  });
});

describe('NotificationEngagementService', () => {
  function fakeDb(result: { data: unknown; error: unknown }) {
    const calls: Array<{ fn: string; args: unknown }> = [];
    return { calls, db: { rpc: async (fn: string, args: unknown) => (calls.push({ fn, args }), result) } };
  }

  it('passes the period and the registered test accounts to the database', async () => {
    const { db, calls } = fakeDb({ data: RAW, error: null });
    const svc = new NotificationEngagementService(db as any, async () => [{ id: '89e4dac0-b25c-4ae5-a0d7-eb5d0e90f8b0', phoneNumber: '+94 77 123 4567' }], () => NOW);
    const e = await svc.get(30);
    expect(calls).toEqual([{ fn: 'admin_notification_engagement', args: { period_days: 30, test_ids: ['89e4dac0-b25c-4ae5-a0d7-eb5d0e90f8b0'], test_phones: ['94771234567'] } }]);
    expect(e.days).toBe(30);
  });

  it('sends only real user ids: hand-added test accounts are matched by phone instead', async () => {
    const { db, calls } = fakeDb({ data: RAW, error: null });
    const uuid = '84499b7b-f357-459a-a40f-3a3b1cf13954';
    const svc = new NotificationEngagementService(db as any, async () => [{ id: 'test_1712', phoneNumber: '0771234567' }, { id: uuid, phoneNumber: '' }], () => NOW);
    await svc.get(7);
    expect(calls[0].args).toMatchObject({ test_ids: [uuid], test_phones: ['0771234567'] });
  });

  it('refuses a period other than 7, 30 or 90 days', async () => {
    const { db } = fakeDb({ data: RAW, error: null });
    const svc = new NotificationEngagementService(db as any, async () => [], () => NOW);
    await expect(svc.get(12)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('says to run the migration when the database function is missing', async () => {
    const { db } = fakeDb({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    const svc = new NotificationEngagementService(db as any, async () => [], () => NOW);
    await expect(svc.get(7)).rejects.toThrow(/045_notification_engagement/);
  });
});
