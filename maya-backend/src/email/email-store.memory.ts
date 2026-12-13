import { randomUUID } from 'node:crypto';
import type { EmailStore, InvoiceRow, NewOutboxRow, OrderFacts, OutboxRow, Recipient, SubFacts } from './email-store.js';

type MemOutboxRow = OutboxRow & { createdAt: Date; providerId: string | null; lastError: string | null; sentAt: Date | null };

/** In-memory EmailStore for tests and local runs without a database. */
export class MemoryEmailStore implements EmailStore {
  readonly outbox: MemOutboxRow[] = [];
  readonly invoices: InvoiceRow[] = [];
  readonly orders: OrderFacts[] = [];
  readonly recipients = new Map<string, Recipient>();
  readonly subs = new Map<string, SubFacts>();

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async enqueue(row: NewOutboxRow): Promise<boolean> {
    if (this.outbox.some((r) => r.idemKey === row.idemKey)) return false;
    const now = this.clock();
    this.outbox.push({
      id: randomUUID(),
      ...row,
      status: 'queued',
      attempts: 0,
      keyVersion: 0,
      nextAttemptAt: now,
      createdAt: now,
      providerId: null,
      lastError: null,
      sentAt: null,
    });
    return true;
  }

  async due(now: Date, limit: number): Promise<OutboxRow[]> {
    return this.outbox
      .filter((r) => r.status === 'queued' && r.nextAttemptAt.getTime() <= now.getTime())
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map((r) => ({ ...r, payload: { ...r.payload } }));
  }

  private row(id: string): MemOutboxRow {
    const r = this.outbox.find((x) => x.id === id);
    if (!r) throw new Error(`no outbox row ${id}`);
    return r;
  }

  async markSent(id: string, providerId: string, now: Date): Promise<void> {
    Object.assign(this.row(id), { status: 'sent', providerId, sentAt: now, lastError: null });
  }

  async markRetry(id: string, attempts: number, nextAttemptAt: Date, error: string, keyVersion: number): Promise<void> {
    Object.assign(this.row(id), { attempts, nextAttemptAt, lastError: error, keyVersion });
  }

  async markFinal(id: string, status: 'failed' | 'skipped', attempts: number, error: string): Promise<void> {
    Object.assign(this.row(id), { status, attempts, lastError: error });
  }

  async insertInvoice(inv: InvoiceRow): Promise<boolean> {
    if (this.invoices.some((i) => i.orderId === inv.orderId || i.invoiceNo === inv.invoiceNo)) return false;
    this.invoices.push(inv);
    return true;
  }

  async invoice(invoiceNo: string): Promise<InvoiceRow | null> {
    return this.invoices.find((i) => i.invoiceNo === invoiceNo) ?? null;
  }

  async recipient(userId: string): Promise<Recipient> {
    return this.recipients.get(userId) ?? { email: null, name: null, phone: null };
  }

  async uninvoicedOrders(since: Date, limit: number): Promise<OrderFacts[]> {
    const invoiced = new Set(this.invoices.map((i) => i.orderId));
    return this.orders
      .filter((o) => o.status === 'completed' && o.createdAt.getTime() >= since.getTime() && !invoiced.has(o.orderId))
      .slice(0, limit);
  }

  async subscriptionFacts(subscriptionId: string | null, userId: string): Promise<SubFacts | null> {
    return (subscriptionId && this.subs.get(subscriptionId)) || this.subs.get(userId) || null;
  }
}
