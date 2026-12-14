import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./inbox-api', () => ({
  fetchInbox: vi.fn(async () => ({ items: [], unread: 0 })),
  markInboxRead: vi.fn(async () => {}),
  markAllInboxRead: vi.fn(async () => {}),
  dismissInboxItem: vi.fn(async () => {}),
}));

import * as api from './inbox-api';
import { InboxStore, PracticeIntent, YourWeekStore } from './inbox-store';
import type { InboxItem } from './inbox-model';

const item = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'a',
  type: 'weekly_report',
  surface: 'foryou',
  priority: 30,
  title: 't',
  body: 'b',
  cta: 'View',
  action: { kind: 'week' },
  payload: null,
  createdAt: '2026-12-13T05:00:00Z',
  expiresAt: null,
  read: false,
  dismissed: false,
  ...over,
});

beforeEach(() => {
  InboxStore.clear();
  YourWeekStore.close();
  vi.mocked(api.dismissInboxItem).mockReset().mockResolvedValue(undefined);
});

describe('inbox store', () => {
  it('YourWeekStore.open then close returns to null', () => {
    const w = item();
    YourWeekStore.open(w);
    expect(YourWeekStore.getState()).toBe(w);
    YourWeekStore.close();
    expect(YourWeekStore.getState()).toBeNull();
  });

  it('PracticeIntent.take is true once after request, then false', () => {
    expect(PracticeIntent.take()).toBe(false);
    const l = vi.fn();
    const off = PracticeIntent.subscribe(l);
    PracticeIntent.request();
    expect(l).toHaveBeenCalledTimes(1);
    expect(PracticeIntent.take()).toBe(true);
    expect(PracticeIntent.take()).toBe(false);
    off();
  });

  it('load fills the items', async () => {
    vi.mocked(api.fetchInbox).mockResolvedValueOnce({ items: [item()], unread: 1 });
    await InboxStore.load();
    expect(InboxStore.getState()).toMatchObject({ loaded: true, items: [item()] });
  });

  it('notification.new for a toast item queues it once', () => {
    const t = item({ id: 't1', surface: 'toast' });
    InboxStore.apply({ type: 'notification.new', item: t });
    InboxStore.apply({ type: 'notification.new', item: t });
    expect(InboxStore.getState().items).toHaveLength(1);
    expect(InboxStore.shiftToast()).toEqual(t);
    expect(InboxStore.shiftToast()).toBeUndefined();
  });

  it('notification.new for a foryou item does not queue a toast', () => {
    InboxStore.apply({ type: 'notification.new', item: item() });
    expect(InboxStore.getState().toastQueue).toEqual([]);
  });

  it('notification.changed with ids marks them read', () => {
    InboxStore.apply({ type: 'notification.new', item: item({ id: 'a' }) });
    InboxStore.apply({ type: 'notification.new', item: item({ id: 'b' }) });
    InboxStore.apply({ type: 'notification.changed', ids: ['a', 'b'], read: true });
    expect(InboxStore.getState().items.every((i) => i.read)).toBe(true);
  });

  it('notification.changed resolved removes the items', () => {
    InboxStore.apply({ type: 'notification.new', item: item({ id: 'a', surface: 'urgent' }) });
    InboxStore.apply({ type: 'notification.changed', ids: ['a'], resolved: true });
    expect(InboxStore.getState().items).toEqual([]);
  });

  it('read is optimistic and calls the API', async () => {
    InboxStore.apply({ type: 'notification.new', item: item({ id: 'a' }) });
    await InboxStore.read('a');
    expect(InboxStore.getState().items[0].read).toBe(true);
    expect(api.markInboxRead).toHaveBeenCalledWith('a');
  });

  it('dismiss restores the item when the API fails', async () => {
    InboxStore.apply({ type: 'notification.new', item: item({ id: 'a' }) });
    vi.mocked(api.dismissInboxItem).mockRejectedValueOnce(new Error('500'));
    await InboxStore.dismiss('a');
    expect(InboxStore.getState().items[0].dismissed).toBe(false);
  });

  it('clear empties everything (sign-out)', () => {
    InboxStore.apply({ type: 'notification.new', item: item({ surface: 'toast' }) });
    InboxStore.clear();
    expect(InboxStore.getState()).toEqual({ items: [], loaded: false, toastQueue: [] });
  });
});
