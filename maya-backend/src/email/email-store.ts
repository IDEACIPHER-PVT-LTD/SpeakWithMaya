export type EmailKind =
  | 'premium_welcome'
  | 'receipt'
  | 'payment_failed'
  | 'intro_ending'
  | 'cancelled'
  | 'welcome'
  | 'weekly_report'
  | 'week_away'
  | 'something_new'
  /** Messages you send from Admin › Notifications with "Also send by email". */
  | 'admin_news'
  | 'admin_offer';

/** Email categories a learner can unsubscribe from. Billing and welcome email have none. */
export type EmailCategory = 'progress' | 'reminders' | 'news';

/** Marketing kinds and their unsubscribe category: confirmed addresses only, capped, quiet hours. */
export const MARKETING_CATEGORY: Partial<Record<EmailKind, EmailCategory>> = {
  weekly_report: 'progress',
  week_away: 'reminders',
  something_new: 'reminders',
  admin_news: 'news',
  admin_offer: 'news',
};
export const MARKETING_KINDS = Object.keys(MARKETING_CATEGORY) as EmailKind[];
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
  confirmedAt?: Date | null;
  bouncedAt?: Date | null;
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
  isUnsubscribed(userId: string, category: EmailCategory): Promise<boolean>;
  /** How many emails whose key starts with `prefix` are in each state. */
  statusCounts(prefix: string): Promise<Record<OutboxStatus, number>>;
  /** Idempotent. */
  unsubscribe(userId: string, category: EmailCategory): Promise<void>;
  /** The learner's invoices, newest first. */
  invoicesFor(userId: string, limit: number): Promise<InvoiceRow[]>;
  /** Undoes an unsubscribe ("Subscribe again" on the unsubscribe page). */
  resubscribe(userId: string, category: EmailCategory): Promise<void>;
  /** Marketing emails sent to the learner at or after `since`. */
  marketingSentSince(userId: string, since: Date): Promise<number>;
  /** Confirms the address only if the learner's current email hashes to `emailHash`. */
  confirmEmail(userId: string, emailHash: string): Promise<boolean>;
  /** Marks every profile with this address (any case) bounced; returns how many. */
  markBounced(email: string): Promise<number>;
  usersWithEmail(email: string): Promise<string[]>;
  /** For the welcome email: on a paid plan, and whether the first-time Premium offer still applies (as in PayHereService). */
  welcomeFacts(userId: string): Promise<WelcomeFacts>;
  /** Clears confirmed and bounced, after the learner changes their address. */
  resetAddressState(userId: string): Promise<void>;
}

export interface WelcomeFacts {
  paid: boolean;
  introOfferAvailable: boolean;
}

export const EMAIL_STORE = Symbol('EMAIL_STORE');
