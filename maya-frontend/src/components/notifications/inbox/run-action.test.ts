import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
vi.mock('expo-router', () => ({ router: { push: vi.fn((p: string) => calls.push(`push:${p}`)) } }));
vi.mock('@/services/store/premium-store', () => ({
  openPremiumSheet: vi.fn((source: string) => calls.push(`premium:${source}`)),
  PremiumStore: { open: vi.fn((s: { kind: string; source: string }) => calls.push(`sheet:${s.kind}:${s.source}`)) },
}));
vi.mock('@/services/notifications/inbox-store', () => ({
  InboxStore: { read: vi.fn(async (id: string) => void calls.push(`read:${id}`)) },
  YourWeekStore: { open: vi.fn((i: { id: string }) => calls.push(`week:${i.id}`)) },
}));

let retryResult: 'ok' | 'fail' = 'ok';
vi.mock('@/services/payment/payment-api', () => ({
  paymentApi: {
    retryMySubscription: vi.fn(async () => {
      calls.push('retry');
      if (retryResult === 'fail') throw new Error('Card declined');
      return { success: true, msg: 'Paid' };
    }),
  },
}));
vi.mock('@/components/ui/alert-modal', () => ({
  mayaAlert: {
    success: vi.fn(async (m: string) => void calls.push(`success:${m}`)),
    error: vi.fn(async (m: string) => void calls.push(`error:${m}`)),
  },
}));

import { runInboxAction, runSecondaryAction } from './run-action';
import type { InboxItem } from '@/services/notifications/inbox-model';

const item = (action: InboxItem['action'], id = 'i1'): InboxItem => ({
  id,
  type: 'x',
  surface: 'foryou',
  priority: 0,
  title: 't',
  body: 'b',
  cta: null,
  action,
  payload: null,
  createdAt: '2026-12-13T05:00:00Z',
  expiresAt: null,
  read: false,
  dismissed: false,
});

beforeEach(() => {
  calls.length = 0;
});

describe('runInboxAction', () => {
  it('route with an outside link falls back to /dashboard', () => {
    runInboxAction(item({ kind: 'route', target: 'https://x' }));
    expect(calls).toContain('push:/dashboard');
  });

  it('route with an app path opens it', () => {
    runInboxAction(item({ kind: 'route', target: '/history' }));
    expect(calls).toContain('push:/history');
  });

  it('premium opens the Premium sheet with source inbox', () => {
    runInboxAction(item({ kind: 'premium' }));
    expect(calls).toContain('premium:inbox');
  });

  it('hint_packs opens the hint packs sheet', () => {
    runInboxAction(item({ kind: 'hint_packs' }));
    expect(calls).toContain('sheet:hints:inbox');
  });

  it('week opens Your week with the item', () => {
    runInboxAction(item({ kind: 'week' }, 'w1'));
    expect(calls).toContain('week:w1');
  });

  it('every action marks the item read first', () => {
    for (const a of [{ kind: 'week' }, { kind: 'premium' }, { kind: 'route', target: '/x' }, null] as InboxItem['action'][]) {
      calls.length = 0;
      runInboxAction(item(a, 'z'));
      expect(calls[0]).toBe('read:z');
    }
  });
});

describe('pay and change card', () => {
  it('pay charges the saved card and says so', async () => {
    retryResult = 'ok';
    await runInboxAction(item({ kind: 'pay' }));
    expect(calls).toEqual(['read:i1', 'retry', 'success:Paid']);
  });

  it('a failed pay explains and opens Account to change the card', async () => {
    retryResult = 'fail';
    await runInboxAction(item({ kind: 'pay' }));
    expect(calls).toEqual(['read:i1', 'retry', 'error:Card declined', 'push:/(tabs)/account']);
  });

  it('change card opens Account', async () => {
    await runInboxAction(item({ kind: 'change_card' }));
    expect(calls).toEqual(['read:i1', 'push:/(tabs)/account']);
  });

  it('the secondary button runs the payload action', async () => {
    const i = { ...item({ kind: 'pay' }), payload: { secondary: { kind: 'change_card', label: 'Change card' } } };
    await runSecondaryAction(i);
    expect(calls).toEqual(['read:i1', 'push:/(tabs)/account']);
  });
});
