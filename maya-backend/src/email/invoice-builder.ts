import { colomboDate } from '../notifications/practice.js';
import type { EmailKind, InvoiceRow, OrderFacts, SubFacts } from './email-store.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-02" → "2 Jan 2027". */
export function formatDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function addDays(ymd: string, days: number): string {
  const t = Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

const BRANDS: Record<string, string> = { VISA: 'Visa', MASTER: 'Mastercard', MASTERCARD: 'Mastercard', AMEX: 'Amex' };

function isSubscription(o: OrderFacts): boolean {
  return o.orderType.startsWith('subscription') || o.orderId.startsWith('MAYA-SUB') || o.orderId.startsWith('MAYA-PREAUTH') || o.orderId.startsWith('MAYA-RENEW');
}

function isHintPack(o: OrderFacts): boolean {
  return o.orderType === 'hint_topup' || o.orderId.startsWith('MAYA-HINTS');
}

function isTalkTime(o: OrderFacts): boolean {
  return o.orderType === 'add_on_topup' || o.orderId.startsWith('MAYA-TOPUP');
}

/** A real, completed PayHere payment. Card updates and uncharged pre-auths are not payments. */
export function isInvoiceable(o: OrderFacts): boolean {
  if (o.status !== 'completed' || !o.gateway.startsWith('payhere') || !(o.amountLkr > 0)) return false;
  if (o.orderId.startsWith('MAYA-CARD-UPDATE')) return false;
  if (o.orderId.startsWith('MAYA-PREAUTH')) {
    const charged = Number(o.rawPayload?.payhere_amount);
    return Number.isFinite(charged) && charged >= o.amountLkr;
  }
  return true;
}

function itemLabel(o: OrderFacts): string {
  if (isHintPack(o)) {
    const hints = o.hintsCredited || Number(o.rawPayload?.checkout?.hints) || 0;
    return hints ? `Hint pack, ${hints} hints` : 'Hint pack';
  }
  if (isTalkTime(o)) return o.minutesCredited ? `Extra talk time, ${o.minutesCredited} minutes` : 'Extra talk time';
  return o.orderType === 'subscription_renewal' ? 'Premium, monthly (renewal)' : 'Premium, monthly';
}

function card(o: OrderFacts, sub: SubFacts | null): { brand: string | null; last4: string | null } {
  const masked: string | null = o.rawPayload?.card_no || sub?.cardMasked || null;
  const method: string | null = o.rawPayload?.method || sub?.method || null;
  const digits = masked?.replace(/\D/g, '') ?? '';
  const last4 = digits.length >= 4 ? digits.slice(-4) : null;
  if (!last4 && !method) return { brand: null, last4: null };
  return { brand: (method && BRANDS[method.toUpperCase()]) || 'Card', last4 };
}

export function buildInvoice(o: OrderFacts, sub: SubFacts | null, paidAt: Date): InvoiceRow {
  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  let nextPayment: string | null = null;
  if (isSubscription(o) && !isHintPack(o) && !isTalkTime(o) && sub?.nextBillingDate) {
    periodStart = colomboDate(paidAt);
    nextPayment = sub.nextBillingDate.slice(0, 10);
    periodEnd = addDays(nextPayment, -1);
    if (periodEnd < periodStart) periodEnd = periodStart;
  }
  const { brand, last4 } = card(o, sub);
  return {
    userId: o.userId,
    invoiceNo: o.orderId,
    orderId: o.orderId,
    items: [
      {
        label: itemLabel(o),
        period: periodStart && periodEnd ? `${formatDay(periodStart)} to ${formatDay(periodEnd)}` : null,
        qty: 1,
        amount: o.amountLkr,
      },
    ],
    amount: o.amountLkr,
    currency: 'LKR',
    paidAt,
    cardBrand: brand,
    cardLast4: last4,
    payherePaymentId: o.payherePaymentId,
    periodStart,
    periodEnd,
    nextPayment,
  };
}

/** First Premium purchase gets the welcome email with the receipt; every other payment a receipt. */
export function emailKindFor(o: OrderFacts): Extract<EmailKind, 'premium_welcome' | 'receipt'> {
  return o.orderType === 'subscription_new' || o.orderType === 'subscription_upgrade' ? 'premium_welcome' : 'receipt';
}
