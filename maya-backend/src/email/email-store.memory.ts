import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { MARKETING_KINDS, type EmailCategory, type EmailStore, type InvoiceRow, type NewOutboxRow, type OrderFacts, type OutboxRow, type OutboxStatus, type Recipient, type SubFacts, type WelcomeFacts } from './email-store.js';

const hashOf = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12);

type MemOutboxRow = OutboxRow & { createdAt: Date; providerId: string | null; lastError: string | null; sentAt: Date | null };

/** In-memory EmailStore for tests and local runs without a database. */
export class MemoryEmailStore implements EmailStore {
  readonly outbox: MemOutboxRow[] = [];
  readonly invoices: InvoiceRow[] = [];
  readonly orders: OrderFacts[] = [];
  readonly recipients = new Map<string, Recipient>();
  readonly subs = new Map<string, SubFacts>();
  readonly unsubscribes = new Set<string>();
  /** Per learner; default Starter with the intro offer available. */
  readonly welcomeFactsByUser = new Map<string, WelcomeFacts>();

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
    const r = this.recipients.get(userId);
    return r ? { confirmedAt: null, bouncedAt: null, ...r } : { email: null, name: null, phone: null, confirmedAt: null, bouncedAt: null };
  }

  async isUnsubscribed(userId: string, category: EmailCategory): Promise<boolean> {
    return this.unsubscribes.has(`${userId}:${category}`);
  }

  async unsubscribe(userId: string, category: EmailCategory): Promise<void> {
    this.unsubscribes.add(`${userId}:${category}`);
  }

  async statusCounts(prefix: string): Promise<Record<OutboxStatus, number>> {
    const out: Record<OutboxStatus, number> = { queued: 0, sent: 0, skipped: 0, failed: 0 };
    for (const r of this.outbox) if (r.idemKey.startsWith(prefix)) out[r.status]++;
    return out;
  }

  async marketingSentSince(userId: string, since: Date): Promise<number> {
    return this.outbox.filter((r) => r.userId === userId && r.status === 'sent' && MARKETING_KINDS.includes(r.kind) && r.sentAt && r.sentAt >= since).length;
  }

  async confirmEmail(userId: string, emailHash: string): Promise<boolean> {
    const r = this.recipients.get(userId);
    if (!r?.email || hashOf(r.email) !== emailHash) return false;
    r.confirmedAt = this.clock();
    return true;
  }

  async markBounced(email: string): Promise<number> {
    const ids = await this.usersWithEmail(email);
    for (const id of ids) this.recipients.get(id)!.bouncedAt = this.clock();
    return ids.length;
  }

  async usersWithEmail(email: string): Promise<string[]> {
    const want = email.trim().toLowerCase();
    return [...this.recipients].filter(([, r]) => r.email?.trim().toLowerCase() === want).map(([id]) => id);
  }

  async invoicesFor(userId: string, limit: number): Promise<InvoiceRow[]> {
    return this.invoices.filter((i) => i.userId === userId).sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime()).slice(0, limit);
  }

  async resubscribe(userId: string, category: EmailCategory): Promise<void> {
    this.unsubscribes.delete(`${userId}:${category}`);
  }

  async welcomeFacts(userId: string): Promise<WelcomeFacts> {
    return this.welcomeFactsByUser.get(userId) ?? { paid: false, introOfferAvailable: true };
  }

  async resetAddressState(userId: string): Promise<void> {
    const r = this.recipients.get(userId);
    if (r) Object.assign(r, { confirmedAt: null, bouncedAt: null });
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
