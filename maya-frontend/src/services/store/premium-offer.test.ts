import { beforeEach, describe, expect, it, vi } from 'vitest';

const checkPremiumOffer = vi.fn();
vi.mock('@/services/notifications/notifications-api', () => ({ checkPremiumOffer: () => checkPremiumOffer() }));
vi.mock('@/services/payment/billing-api', () => ({ billingApi: {} }));

const { PremiumStore } = await import('./premium-store');

describe('after-call Premium offer asks the server first', () => {
  beforeEach(() => {
    PremiumStore.clear();
    checkPremiumOffer.mockReset();
  });

  it('opens the offer when the server says show', async () => {
    checkPremiumOffer.mockResolvedValue({ show: true, logId: 'L1' });
    PremiumStore.queueAfterCall('daily_limit');
    await PremiumStore.openQueuedAfterCall('call_complete');
    expect(PremiumStore.getState().sheet).toEqual({
      kind: 'premium',
      source: 'call_complete',
      reason: 'daily_limit',
      offerLogId: 'L1',
    });
  });

  it('does not open it when the server says no', async () => {
    checkPremiumOffer.mockResolvedValue({ show: false });
    PremiumStore.queueAfterCall('daily_limit');
    await PremiumStore.openQueuedAfterCall('call_complete');
    expect(PremiumStore.getState().sheet).toBeNull();
  });

  it('does not open it when the check fails', async () => {
    checkPremiumOffer.mockRejectedValue(new Error('offline'));
    PremiumStore.queueAfterCall('daily_limit');
    await PremiumStore.openQueuedAfterCall('call_complete');
    expect(PremiumStore.getState().sheet).toBeNull();
  });

  it('does not ask the server when nothing is queued', async () => {
    await PremiumStore.openQueuedAfterCall('call_complete');
    expect(checkPremiumOffer).not.toHaveBeenCalled();
  });

  it('does not replace a popup that opened while the check was running', async () => {
    let answer: (v: { show: boolean; logId?: string }) => void = () => {};
    checkPremiumOffer.mockReturnValue(new Promise((r) => (answer = r)));
    PremiumStore.queueAfterCall('daily_limit');
    const pending = PremiumStore.openQueuedAfterCall('call_complete');
    PremiumStore.open({ kind: 'hints' });
    answer({ show: true, logId: 'L2' });
    await pending;
    expect(PremiumStore.getState().sheet).toEqual({ kind: 'hints' });
  });
});
