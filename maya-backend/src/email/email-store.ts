export type EmailKind = 'premium_welcome' | 'receipt' | 'payment_failed' | 'intro_ending' | 'cancelled';
export type OutboxStatus = 'queued' | 'sent' | 'failed' | 'skipped';

/** Kinds that carry the PDF invoice and need the invoice header settings. */
export const RECEIPT_KINDS: readonly EmailKind[] = ['premium_welcome', 'receipt'];

export interface OutboxRow {
  id: string;
  userId: string;
  kind: EmailKind;
  idemKey: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  /** Bumped after a definite refusal; the Idempotency-Key sent is idemKey + "#v<n>" when n > 0. */
  keyVersion: number;
  nextAttemptAt: Date;
}

export interface InvoiceItem {
  label: string;
  /** e.g. "13 Dec 2026 to 12 Jan 2027"; null for hint packs and talk time. */
  period: string | null;
  qty: number;
  amount: number;
}

export interface InvoiceRow {
  userId: string;
  invoiceNo: string;
  orderId: string;
  items: InvoiceItem[];
  amount: number;
  currency: 'LKR';
  paidAt: Date;
  cardBrand: string | null;
  cardLast4: string | null;
  payherePaymentId: string | null;
  /** YYYY-MM-DD, subscriptions only. */
  periodStart: string | null;
  periodEnd: string | null;
  nextPayment: string | null;
}

/** A row of `orders` as the receipt sweep needs it. */
export interface OrderFacts {
  userId: string;
  orderId: string;
  orderType: string;
  gateway: string;
  status: string;
  amountLkr: number;
  hintsCredited: number;
  minutesCredited: number;
  subscriptionId: string | null;
  createdAt: Date;
  payherePaymentId: string | null;
  rawPayload: any;
}

export interface SubFacts {
  nextBillingDate: string | null;
  cardMasked: string | null;
  method: string | null;
}

export interface Recipient {
  email: string | null;
  name: string | null;
  phone: string | null;
}

export interface NewOutboxRow {
  userId: string;
  kind: EmailKind;
  idemKey: string;
  payload: Record<string, unknown>;
}

export interface EmailStore {
  /** false when a row with the same idemKey already exists. */
  enqueue(row: NewOutboxRow): Promise<boolean>;
  /** Queued rows whose next attempt is due, oldest first. */
  due(now: Date, limit: number): Promise<OutboxRow[]>;
  markSent(id: string, providerId: string, now: Date): Promise<void>;
  markRetry(id: string, attempts: number, nextAttemptAt: Date, error: string, keyVersion: number): Promise<void>;
  markFinal(id: string, status: 'failed' | 'skipped', attempts: number, error: string): Promise<void>;
  /** false when the order already has an invoice. */
  insertInvoice(inv: InvoiceRow): Promise<boolean>;
  invoice(invoiceNo: string): Promise<InvoiceRow | null>;
  recipient(userId: string): Promise<Recipient>;
  /** Completed orders created at or after `since` that have no invoice yet. */
  uninvoicedOrders(since: Date, limit: number): Promise<OrderFacts[]>;
  subscriptionFacts(subscriptionId: string | null, userId: string): Promise<SubFacts | null>;
}

export const EMAIL_STORE = Symbol('EMAIL_STORE');
