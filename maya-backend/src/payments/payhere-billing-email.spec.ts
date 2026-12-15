import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { PayHereService } from './payhere.service.js';
import { colomboDate } from '../notifications/practice.js';

function setup() {
  const config = new ConfigService({ SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEY: 'k' });
  const catalog = { getPremiumConfig: async () => ({ name: 'Premium', priceLkr: 1990, introPriceLkr: 990, introMonths: 2, hintsPerPeriod: 50 }) };
  const triggers = { paymentFailed: vi.fn(async () => undefined) };
  const email = { enqueue: vi.fn(async () => undefined) };
  const svc = new PayHereService(config, undefined, catalog as any, triggers as any, email as any);
  return { svc, triggers, email };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('PayHereService billing email', () => {
  it('payment failed queues one email per episode with the amount and the day', async () => {
    const { svc, triggers, email } = setup();
    svc.notifyPaymentFailed('u1', 's1:2027-01-13', 1990);
    await flush();
    expect(triggers.paymentFailed).toHaveBeenCalledWith('u1', 's1:2027-01-13');
    expect(email.enqueue).toHaveBeenCalledWith('u1', 'payment_failed', { amount: 1990, triedOn: colomboDate(new Date()) }, 'payment_failed/s1:2027-01-13');
  });

  it('payment failed falls back to the Premium price when the amount is unknown', async () => {
    const { svc, email } = setup();
    svc.notifyPaymentFailed('u1', 'ep', undefined);
    await flush();
    expect(email.enqueue).toHaveBeenCalledWith('u1', 'payment_failed', expect.objectContaining({ amount: 1990 }), 'payment_failed/ep');
  });

  it('cancelled queues one email per subscription with the last Premium day', async () => {
    const { svc, email } = setup();
    svc.notifyCancelled('u1', 's1', '2027-01-13');
    await flush();
    expect(email.enqueue).toHaveBeenCalledWith('u1', 'cancelled', { endsOn: '2027-01-12' }, 'cancelled/s1');
  });

  it('cancelled sends nothing without a next billing date', async () => {
    const { svc, email } = setup();
    svc.notifyCancelled('u1', 's1', null);
    await flush();
    expect(email.enqueue).not.toHaveBeenCalled();
  });
});
