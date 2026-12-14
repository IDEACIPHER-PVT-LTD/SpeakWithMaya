import { describe, expect, it } from 'vitest';
import { ReceiptSweep } from './receipt-sweep.js';
import { MemoryEmailStore } from './email-store.memory.js';
import type { EmailKind, OrderFacts } from './email-store.js';

const now = new Date('2026-12-13T10:00:00Z');

const order = (orderId: string, over: Partial<OrderFacts> = {}): OrderFacts => ({
  userId: 'u1',
  orderId,
  orderType: 'subscription_new',
  gateway: 'payhere_token',
  status: 'completed',
  amountLkr: 1990,
  hintsCredited: 0,
  minutesCredited: 0,
  subscriptionId: 's1',
  createdAt: new Date(now.getTime() - 60_000),
  payherePaymentId: 'p1',
  rawPayload: {},
  ...over,
});

function setup(since: Date | null = new Date('2026-12-01T00:00:00Z')) {
  const store = new MemoryEmailStore(() => now);
  store.subs.set('s1', { nextBillingDate: '2027-01-13', cardMasked: '************4242', method: 'VISA' });
  const queued: { userId: string; kind: EmailKind; payload: Record<string, unknown>; key: string }[] = [];
  const email = {
    enqueue: async (userId: string, kind: EmailKind, payload: Record<string, unknown>, key: string) => {
      queued.push({ userId, kind, payload, key });
    },
  };
  return { store, queued, sweep: new ReceiptSweep(store, email, { since, enabled: true }) };
}

describe('ReceiptSweep', () => {
  it('does nothing until RECEIPTS_SINCE is set', async () => {
    const { store, queued, sweep } = setup(null);
    store.orders.push(order('MAYA-SUB-FIRST-1'));
    expect(await sweep.run(now)).toBe(0);
    expect(store.invoices).toEqual([]);
    expect(queued).toEqual([]);
  });

  it('writes an invoice and queues the welcome email for a first Premium payment', async () => {
    const { store, queued, sweep } = setup();
    store.orders.push(order('MAYA-SUB-FIRST-1'));
    expect(await sweep.run(now)).toBe(1);
    expect(store.invoices).toHaveLength(1);
    expect(store.invoices[0]).toMatchObject({ invoiceNo: 'MAYA-SUB-FIRST-1', cardLast4: '4242', nextPayment: '2027-01-13', paidAt: new Date(now.getTime() - 60_000) });
    expect(queued).toEqual([{ userId: 'u1', kind: 'premium_welcome', payload: { invoiceNo: 'MAYA-SUB-FIRST-1' }, key: 'receipt/MAYA-SUB-FIRST-1' }]);
  });

  it('queues a plain receipt for a renewal', async () => {
    const { store, queued, sweep } = setup();
    store.orders.push(order('MAYA-SUB-AUTO-2', { orderType: 'subscription_renewal' }));
    await sweep.run(now);
    expect(queued[0]).toMatchObject({ kind: 'receipt', key: 'receipt/MAYA-SUB-AUTO-2' });
  });

  it('a second run finds nothing new', async () => {
    const { store, queued, sweep } = setup();
    store.orders.push(order('MAYA-SUB-FIRST-1'));
    await sweep.run(now);
    expect(await sweep.run(now)).toBe(0);
    expect(queued).toHaveLength(1);
  });

  it('skips card updates and uncharged pre-auths', async () => {
    const { store, queued, sweep } = setup();
    store.orders.push(order('MAYA-CARD-UPDATE-1', { amountLkr: 10 }), order('MAYA-PREAUTH-PREMIUM-1', { rawPayload: { payhere_amount: '0.00' } }));
    expect(await sweep.run(now)).toBe(0);
    expect(store.invoices).toEqual([]);
    expect(queued).toEqual([]);
  });

  it('looks back at most 3 days, even with an older RECEIPTS_SINCE', async () => {
    const { store, sweep } = setup(new Date('2026-01-01T00:00:00Z'));
    store.orders.push(order('OLD', { createdAt: new Date(now.getTime() - 4 * 86_400_000) }), order('NEW'));
    await sweep.run(now);
    expect(store.invoices.map((i) => i.orderId)).toEqual(['NEW']);
  });

  it('ignores orders from before RECEIPTS_SINCE', async () => {
    const { store, sweep } = setup(new Date(now.getTime() - 30_000));
    store.orders.push(order('BEFORE'));
    expect(await sweep.run(now)).toBe(0);
  });

  it('does not queue an email when another run already invoiced the order', async () => {
    const { store, queued, sweep } = setup();
    store.orders.push(order('MAYA-SUB-FIRST-1'));
    store.insertInvoice = async () => false;
    expect(await sweep.run(now)).toBe(0);
    expect(queued).toEqual([]);
  });
});
