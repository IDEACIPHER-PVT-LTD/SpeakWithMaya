import { describe, expect, it } from 'vitest';
import { buildInvoice, emailKindFor, formatDay, isInvoiceable } from './invoice-builder.js';
import type { OrderFacts } from './email-store.js';

// 13 Dec 2026, 10:42 in Colombo (UTC+5:30)
const paidAt = new Date('2026-12-13T05:12:00Z');

const order = (over: Partial<OrderFacts> = {}): OrderFacts => ({
  userId: 'u1',
  orderId: 'MAYA-SUB-AUTO-1',
  orderType: 'subscription_new',
  gateway: 'payhere',
  status: 'completed',
  amountLkr: 1990,
  hintsCredited: 0,
  minutesCredited: 0,
  subscriptionId: 's1',
  createdAt: paidAt,
  payherePaymentId: '320027',
  rawPayload: { method: 'VISA', card_no: '************4242' },
  ...over,
});

const sub = { nextBillingDate: '2027-01-13', cardMasked: '************1111', method: 'MASTER' };

describe('isInvoiceable', () => {
  it('accepts a completed PayHere payment', () => {
    expect(isInvoiceable(order())).toBe(true);
    expect(isInvoiceable(order({ gateway: 'payhere_token' }))).toBe(true);
  });

  it('rejects unfinished, unpaid and non-PayHere orders', () => {
    expect(isInvoiceable(order({ status: 'pending' }))).toBe(false);
    expect(isInvoiceable(order({ amountLkr: 0 }))).toBe(false);
    expect(isInvoiceable(order({ gateway: 'mock' }))).toBe(false);
    expect(isInvoiceable(order({ gateway: 'telco' }))).toBe(false);
  });

  it('rejects card updates', () => {
    expect(isInvoiceable(order({ orderId: 'MAYA-CARD-UPDATE-1', amountLkr: 10 }))).toBe(false);
  });

  it('accepts a pre-auth order only when PayHere charged the full amount', () => {
    expect(isInvoiceable(order({ orderId: 'MAYA-PREAUTH-PREMIUM-1', rawPayload: { payhere_amount: '1990.00' } }))).toBe(true);
    expect(isInvoiceable(order({ orderId: 'MAYA-PREAUTH-PREMIUM-1', rawPayload: { payhere_amount: '0.00' } }))).toBe(false);
    expect(isInvoiceable(order({ orderId: 'MAYA-PREAUTH-PREMIUM-1', rawPayload: {} }))).toBe(false);
  });
});

describe('buildInvoice', () => {
  it('builds a Premium invoice with the period up to the day before the next payment', () => {
    const inv = buildInvoice(order(), sub, paidAt);
    expect(inv).toEqual({
      userId: 'u1',
      invoiceNo: 'MAYA-SUB-AUTO-1',
      orderId: 'MAYA-SUB-AUTO-1',
      items: [{ label: 'Premium, monthly', period: '13 Dec 2026 to 12 Jan 2027', qty: 1, amount: 1990 }],
      amount: 1990,
      currency: 'LKR',
      paidAt,
      cardBrand: 'Visa',
      cardLast4: '4242',
      payherePaymentId: '320027',
      periodStart: '2026-12-13',
      periodEnd: '2027-01-12',
      nextPayment: '2027-01-13',
    });
  });

  it('marks renewals', () => {
    expect(buildInvoice(order({ orderType: 'subscription_renewal' }), sub, paidAt).items[0].label).toBe('Premium, monthly (renewal)');
  });

  it('leaves the period out when the next billing date is unknown', () => {
    const inv = buildInvoice(order(), null, paidAt);
    expect(inv.items[0].period).toBeNull();
    expect(inv).toMatchObject({ periodStart: null, periodEnd: null, nextPayment: null });
  });

  it('names a hint pack by its hints and has no period', () => {
    const inv = buildInvoice(order({ orderId: 'MAYA-HINTS-1', orderType: 'hint_topup', amountLkr: 590, hintsCredited: 20 }), sub, paidAt);
    expect(inv.items).toEqual([{ label: 'Hint pack, 20 hints', period: null, qty: 1, amount: 590 }]);
    expect(inv).toMatchObject({ periodStart: null, nextPayment: null });
  });

  it('falls back to the hints chosen at checkout', () => {
    const inv = buildInvoice(
      order({ orderId: 'MAYA-HINTS-AUTO-1', orderType: 'hint_topup', hintsCredited: 0, rawPayload: { checkout: { hints: 50 } } }),
      null,
      paidAt,
    );
    expect(inv.items[0].label).toBe('Hint pack, 50 hints');
  });

  it('names extra talk time by its minutes', () => {
    const inv = buildInvoice(order({ orderId: 'MAYA-TOPUP-1', orderType: 'add_on_topup', minutesCredited: 60 }), sub, paidAt);
    expect(inv.items[0]).toEqual({ label: 'Extra talk time, 60 minutes', period: null, qty: 1, amount: 1990 });
  });

  it('takes the card from the subscription when the payment has none', () => {
    const inv = buildInvoice(order({ rawPayload: {} }), sub, paidAt);
    expect(inv).toMatchObject({ cardBrand: 'Mastercard', cardLast4: '1111' });
  });

  it('says Card when the brand is unknown, and null when there is no card at all', () => {
    expect(buildInvoice(order({ rawPayload: { method: 'TEST', card_no: '4242' } }), null, paidAt)).toMatchObject({ cardBrand: 'Card', cardLast4: '4242' });
    expect(buildInvoice(order({ rawPayload: {} }), null, paidAt)).toMatchObject({ cardBrand: null, cardLast4: null });
  });
});

describe('emailKindFor', () => {
  it('welcomes a new Premium learner and sends a plain receipt otherwise', () => {
    expect(emailKindFor(order({ orderType: 'subscription_new' }))).toBe('premium_welcome');
    expect(emailKindFor(order({ orderType: 'subscription_upgrade' }))).toBe('premium_welcome');
    expect(emailKindFor(order({ orderType: 'subscription_renewal' }))).toBe('receipt');
    expect(emailKindFor(order({ orderType: 'hint_topup' }))).toBe('receipt');
  });
});

describe('formatDay', () => {
  it('formats a YYYY-MM-DD day', () => {
    expect(formatDay('2027-01-02')).toBe('2 Jan 2027');
  });
});
