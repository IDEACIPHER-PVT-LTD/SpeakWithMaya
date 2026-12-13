import { describe, expect, it } from 'vitest';
import { MemoryEmailStore } from './email-store.memory.js';
import type { InvoiceRow, OrderFacts } from './email-store.js';

const t0 = new Date('2026-12-13T10:00:00Z');

const invoice = (orderId: string): InvoiceRow => ({
  userId: 'u1',
  invoiceNo: orderId,
  orderId,
  items: [{ label: 'Premium, monthly', period: null, qty: 1, amount: 1990 }],
  amount: 1990,
  currency: 'LKR',
  paidAt: t0,
  cardBrand: 'Visa',
  cardLast4: '4242',
  payherePaymentId: 'p1',
  periodStart: null,
  periodEnd: null,
  nextPayment: null,
});

const order = (orderId: string, over: Partial<OrderFacts> = {}): OrderFacts => ({
  userId: 'u1',
  orderId,
  orderType: 'subscription_new',
  gateway: 'payhere',
  status: 'completed',
  amountLkr: 1990,
  hintsCredited: 0,
  minutesCredited: 0,
  subscriptionId: null,
  createdAt: t0,
  payherePaymentId: 'p1',
  rawPayload: {},
  ...over,
});

describe('MemoryEmailStore', () => {
  it('enqueue refuses a second row with the same key', async () => {
    const s = new MemoryEmailStore(() => t0);
    expect(await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'k', payload: {} })).toBe(true);
    expect(await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'k', payload: {} })).toBe(false);
    expect(s.outbox).toHaveLength(1);
  });

  it('due returns queued rows whose time has come, oldest first', async () => {
    let now = t0;
    const s = new MemoryEmailStore(() => now);
    await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'a', payload: {} });
    now = new Date(t0.getTime() + 1000);
    await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'b', payload: {} });
    await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'c', payload: {} });
    const [a, b, c] = s.outbox;
    await s.markRetry(b.id, 1, new Date(t0.getTime() + 60_000), 'later', 1);
    await s.markSent(c.id, 'em_1', now);
    const due = await s.due(new Date(t0.getTime() + 2000), 10);
    expect(due.map((r) => r.idemKey)).toEqual(['a']);
    expect((await s.due(new Date(t0.getTime() + 60_000), 10)).map((r) => r.idemKey)).toEqual(['a', 'b']);
    expect(a.status).toBe('queued');
    expect(b.keyVersion).toBe(1);
  });

  it('markFinal ends the row', async () => {
    const s = new MemoryEmailStore(() => t0);
    await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'a', payload: {} });
    await s.markFinal(s.outbox[0].id, 'skipped', 1, 'no address');
    expect(s.outbox[0]).toMatchObject({ status: 'skipped', attempts: 1, lastError: 'no address' });
    expect(await s.due(t0, 10)).toEqual([]);
  });

  it('insertInvoice refuses a second invoice for the same order', async () => {
    const s = new MemoryEmailStore(() => t0);
    expect(await s.insertInvoice(invoice('MAYA-SUB-1'))).toBe(true);
    expect(await s.insertInvoice(invoice('MAYA-SUB-1'))).toBe(false);
    expect(await s.invoice('MAYA-SUB-1')).toMatchObject({ orderId: 'MAYA-SUB-1' });
    expect(await s.invoice('nope')).toBeNull();
  });

  it('uninvoicedOrders skips invoiced, old and unfinished orders', async () => {
    const s = new MemoryEmailStore(() => t0);
    s.orders.push(
      order('A'),
      order('B'),
      order('OLD', { createdAt: new Date(t0.getTime() - 1000) }),
      order('PENDING', { status: 'pending' }),
    );
    await s.insertInvoice(invoice('B'));
    expect((await s.uninvoicedOrders(t0, 10)).map((o) => o.orderId)).toEqual(['A']);
  });
});

describe('MemoryEmailStore address state', () => {
  it('unsubscribe is per category and idempotent', async () => {
    const s = new MemoryEmailStore(() => t0);
    await s.unsubscribe('u1', 'progress');
    await s.unsubscribe('u1', 'progress');
    expect(await s.isUnsubscribed('u1', 'progress')).toBe(true);
    expect(await s.isUnsubscribed('u1', 'reminders')).toBe(false);
  });

  it('counts marketing emails sent since a time', async () => {
    const s = new MemoryEmailStore(() => t0);
    await s.enqueue({ userId: 'u1', kind: 'weekly_report', idemKey: 'a', payload: {} });
    await s.enqueue({ userId: 'u1', kind: 'week_away', idemKey: 'b', payload: {} });
    await s.enqueue({ userId: 'u1', kind: 'receipt', idemKey: 'c', payload: {} });
    await s.enqueue({ userId: 'u1', kind: 'something_new', idemKey: 'd', payload: {} });
    const [a, b, c] = s.outbox;
    await s.markSent(a.id, 'x', new Date(t0.getTime() - 8 * 86_400_000));
    await s.markSent(b.id, 'x', t0);
    await s.markSent(c.id, 'x', t0);
    expect(await s.marketingSentSince('u1', new Date(t0.getTime() - 7 * 86_400_000))).toBe(1);
  });

  it('confirms only the address the token was made for', async () => {
    const s = new MemoryEmailStore(() => t0);
    s.recipients.set('u1', { email: 'New@Example.com', name: null, phone: null, confirmedAt: null, bouncedAt: null });
    expect(await s.confirmEmail('u1', 'wrong-hash')).toBe(false);
    expect((await s.recipient('u1')).confirmedAt).toBeNull();
    const { emailHash } = await import('./email.service.js');
    expect(await s.confirmEmail('u1', emailHash('new@example.com'))).toBe(true);
    expect((await s.recipient('u1')).confirmedAt).toEqual(t0);
  });

  it('marks every profile with the address bounced, ignoring case', async () => {
    const s = new MemoryEmailStore(() => t0);
    s.recipients.set('u1', { email: 'A@b.co', name: null, phone: null, confirmedAt: null, bouncedAt: null });
    s.recipients.set('u2', { email: 'z@b.co', name: null, phone: null, confirmedAt: null, bouncedAt: null });
    expect(await s.markBounced('a@B.co')).toBe(1);
    expect((await s.recipient('u1')).bouncedAt).toEqual(t0);
    expect((await s.recipient('u2')).bouncedAt).toBeNull();
  });

  it('finds learners by address and resets address state', async () => {
    const s = new MemoryEmailStore(() => t0);
    s.recipients.set('u1', { email: 'a@b.co', name: null, phone: null, confirmedAt: t0, bouncedAt: t0 });
    expect(await s.usersWithEmail('A@B.co')).toEqual(['u1']);
    await s.resetAddressState('u1');
    expect(await s.recipient('u1')).toMatchObject({ confirmedAt: null, bouncedAt: null });
  });

  it('resubscribe removes one category only', async () => {
    const s = new MemoryEmailStore(() => t0);
    await s.unsubscribe('u1', 'progress');
    await s.unsubscribe('u1', 'reminders');
    await s.resubscribe('u1', 'progress');
    expect(await s.isUnsubscribed('u1', 'progress')).toBe(false);
    expect(await s.isUnsubscribed('u1', 'reminders')).toBe(true);
  });
});
