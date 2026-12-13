import { describe, expect, it } from 'vitest';
import { EmailService, emailHash, type EmailSettings } from './email.service.js';
import { MemoryEmailStore } from './email-store.memory.js';
import type { InvoiceRow } from './email-store.js';
import type { EmailMessage, EmailSender, SendResult } from './email-sender.js';

const t0 = new Date('2026-12-13T10:00:00Z');
const header = { companyName: 'Idea Cipher (Pvt) Ltd', postalAddress: '12 Galle Road, Colombo 03', supportEmail: 'help@example.com' };
const settings: EmailSettings = { webOrigin: 'https://app.example.com', header };

const invoice: InvoiceRow = {
  userId: 'u1',
  invoiceNo: 'MAYA-SUB-1',
  orderId: 'MAYA-SUB-1',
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
};

/** Answers each send with the next scripted result (the last one repeats). */
class ScriptedSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  constructor(private readonly results: SendResult[] = [{ ok: true, id: 'em_1' }]) {}
  async send(msg: EmailMessage): Promise<SendResult> {
    this.sent.push(msg);
    return this.results[Math.min(this.sent.length - 1, this.results.length - 1)];
  }
}

function setup(results?: SendResult[], s: EmailSettings = settings) {
  const store = new MemoryEmailStore(() => t0);
  store.recipients.set('u1', { email: 'learner@example.com', name: 'Tharindu', phone: '+94771234567' });
  const sender = new ScriptedSender(results);
  const svc = new EmailService(store, sender, s);
  return { store, sender, svc };
}

describe('EmailService', () => {
  it('sends a payment-failed email and marks it sent', async () => {
    const { store, sender, svc } = setup();
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'payment_failed/s1:2026-12');
    expect(await svc.flush(t0)).toEqual({ sent: 1, retried: 0, failed: 0, skipped: 0 });
    expect(sender.sent[0]).toMatchObject({ to: 'learner@example.com', idempotencyKey: 'payment_failed/s1:2026-12' });
    expect(sender.sent[0].subject).toContain('Payment failed');
    expect(sender.sent[0].html).toContain('LKR 1,990.00');
    expect(store.outbox[0]).toMatchObject({ status: 'sent', providerId: 'em_1' });
  });

  it('attaches the PDF invoice to a receipt', async () => {
    const { store, sender, svc } = setup();
    await store.insertInvoice(invoice);
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'MAYA-SUB-1' }, 'receipt/MAYA-SUB-1');
    await svc.flush(t0);
    const att = sender.sent[0].attachments!;
    expect(att).toHaveLength(1);
    expect(att[0].filename).toBe('Invoice-MAYA-SUB-1.pdf');
    expect(att[0].content.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('never sends the same row twice', async () => {
    const { sender, svc } = setup();
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'cancelled/s1');
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'cancelled/s1');
    await svc.flush(t0);
    await svc.flush(new Date(t0.getTime() + 3_600_000));
    expect(sender.sent).toHaveLength(1);
  });

  it('skips a learner with no email address', async () => {
    const { store, sender, svc } = setup();
    store.recipients.set('u1', { email: null, name: 'T', phone: null });
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1 });
    expect(sender.sent).toHaveLength(0);
    expect(store.outbox[0]).toMatchObject({ status: 'skipped', lastError: 'no email address' });
  });

  it('skips an address that is not an email', async () => {
    const { store, svc } = setup();
    store.recipients.set('u1', { email: 'not-an-email', name: 'T', phone: null });
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ skipped: 1 });
  });

  it('holds receipts while the invoice header is not set, but still sends other billing email', async () => {
    const { store, sender, svc } = setup(undefined, { ...settings, header: null });
    await store.insertInvoice(invoice);
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'MAYA-SUB-1' }, 'receipt/MAYA-SUB-1');
    await svc.enqueue('u1', 'payment_failed', { amount: 1990, triedOn: '2026-12-13' }, 'pf');
    expect(await svc.flush(t0)).toEqual({ sent: 1, retried: 1, failed: 0, skipped: 0 });
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['pf']);
    const held = store.outbox[0];
    expect(held).toMatchObject({ status: 'queued', attempts: 0, lastError: 'invoice header not set' });
    expect(held.nextAttemptAt.getTime()).toBe(t0.getTime() + 15 * 60_000);
  });

  it('fails a receipt whose invoice row is missing', async () => {
    const { store, svc } = setup();
    await svc.enqueue('u1', 'receipt', { invoiceNo: 'NOPE' }, 'receipt/NOPE');
    expect(await svc.flush(t0)).toMatchObject({ failed: 1 });
    expect(store.outbox[0]).toMatchObject({ status: 'failed', lastError: 'invoice NOPE not found' });
  });

  it('backs off on a provider error and keeps the same key', async () => {
    const { store, sender, svc } = setup([{ ok: false, retry: 'later', error: '503 service_unavailable' }, { ok: true, id: 'em_2' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ retried: 1 });
    const row = store.outbox[0];
    expect(row).toMatchObject({ status: 'queued', attempts: 1, keyVersion: 0 });
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 5 * 60_000);
    await svc.flush(new Date(t0.getTime() + 5 * 60_000));
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['k', 'k']);
    expect(row.status).toBe('sent');
  });

  it('doubles the wait each time (7th try waits 5 h 20 min)', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'later', error: '500' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    const row = store.outbox[0];
    row.attempts = 6;
    await svc.flush(t0);
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 5 * 64 * 60_000);
  });

  it('honours retry-after and takes a new key after a rate limit', async () => {
    const { store, sender, svc } = setup([{ ok: false, retry: 'later', retryAfterSeconds: 3, notSent: true, error: '429' }, { ok: true, id: 'em_2' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    await svc.flush(t0);
    const row = store.outbox[0];
    expect(row).toMatchObject({ keyVersion: 1, attempts: 1 });
    expect(row.nextAttemptAt.getTime()).toBe(t0.getTime() + 3000);
    await svc.flush(new Date(t0.getTime() + 3000));
    expect(sender.sent.map((m) => m.idempotencyKey)).toEqual(['k', 'k#v1']);
  });

  it('waits for the next UTC midnight when the quota is used up', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'tomorrow', notSent: true, error: '429 daily_quota_exceeded' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    await svc.flush(t0);
    expect(store.outbox[0].nextAttemptAt.toISOString()).toBe('2026-12-14T00:00:00.000Z');
  });

  it('gives up at once on a request that can never work', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'never', error: '403 validation_error: domain not verified' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    expect(await svc.flush(t0)).toMatchObject({ failed: 1 });
    expect(store.outbox[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('gives up after 8 tries', async () => {
    const { store, svc } = setup([{ ok: false, retry: 'later', error: '500' }]);
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    store.outbox[0].attempts = 7;
    expect(await svc.flush(t0)).toMatchObject({ failed: 1 });
    expect(store.outbox[0]).toMatchObject({ status: 'failed', attempts: 8 });
  });

  it('enqueue never throws', async () => {
    const { store, svc } = setup();
    store.enqueue = async () => {
      throw new Error('db down');
    };
    await expect(svc.enqueue('u1', 'cancelled', {}, 'k')).resolves.toBeUndefined();
  });

  it('a second flush while one is running does nothing', async () => {
    const { svc } = setup();
    await svc.enqueue('u1', 'cancelled', { endsOn: '2027-01-12' }, 'k');
    const [a, b] = await Promise.all([svc.flush(t0), svc.flush(t0)]);
    expect(a.sent + b.sent).toBe(1);
  });

  it('hashes addresses for logs', () => {
    expect(emailHash('Learner@Example.com')).toBe(emailHash('learner@example.com'));
    expect(emailHash('learner@example.com')).toMatch(/^[0-9a-f]{12}$/);
  });
});
