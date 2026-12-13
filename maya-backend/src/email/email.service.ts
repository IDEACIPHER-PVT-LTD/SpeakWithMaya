import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'node:crypto';
import { EMAIL_SENDER, type EmailAttachment, type EmailSender } from './email-sender.js';
import { EMAIL_STORE, RECEIPT_KINDS, type EmailKind, type EmailStore, type OutboxRow, type Recipient } from './email-store.js';
import { renderInvoicePdf, type InvoiceHeader } from './invoice-pdf.js';
import { renderEmail, type EmailCtx } from './templates.js';

export interface EmailSettings {
  webOrigin: string;
  /** Company name, postal address and support email for invoices; null until all three are set. */
  header: InvoiceHeader | null;
  /** false turns the cron off (tests, local runs). The service still works when called. */
  workerEnabled?: boolean;
}

export const EMAIL_SETTINGS = Symbol('EMAIL_SETTINGS');

const BATCH = 25;
const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 6 * 3_600_000;
const HEADER_WAIT_MS = 15 * 60_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** First 12 hex chars of sha256(lowercased address): lets logs follow one address without holding it. */
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12);
}

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

type FlushStats = { sent: number; retried: number; failed: number; skipped: number };

/**
 * Billing email: `enqueue` writes an outbox row (deduped by its key); the worker sends due rows
 * through the EmailSender, attaching the PDF invoice to receipts, and retries per the result.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private running = false;

  constructor(
    @Inject(EMAIL_STORE) private readonly store: EmailStore,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    @Inject(EMAIL_SETTINGS) private readonly settings: EmailSettings,
  ) {}

  /** Queues one email. The same key never queues twice. Never throws: billing flows must not fail on email. */
  async enqueue(userId: string, kind: EmailKind, payload: Record<string, unknown>, idemKey: string): Promise<void> {
    try {
      const added = await this.store.enqueue({ userId, kind, idemKey, payload });
      if (added) this.logger.log(`Email queued: ${kind} ${idemKey}`);
    } catch (err) {
      this.logger.error(`Email enqueue failed (${kind} ${idemKey}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  @Cron('30 * * * * *')
  async tick(): Promise<void> {
    if (this.settings.workerEnabled === false) return;
    await this.flush().catch((err) => this.logger.error(`Email worker failed: ${err instanceof Error ? err.message : String(err)}`));
  }

  async flush(now: Date = new Date()): Promise<FlushStats> {
    const stats: FlushStats = { sent: 0, retried: 0, failed: 0, skipped: 0 };
    if (this.running) return stats;
    this.running = true;
    try {
      const rows = await this.store.due(now, BATCH);
      let headerWarned = false;
      for (const row of rows) {
        const outcome = await this.process(row, now, () => {
          if (!headerWarned) this.logger.warn('Receipts are waiting: set INVOICE_COMPANY_NAME, INVOICE_POSTAL_ADDRESS and SUPPORT_EMAIL.');
          headerWarned = true;
        }).catch(async (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.error(`Email ${row.kind} ${row.idemKey} errored: ${msg}`);
          return this.retry(row, now, { error: msg }, row.attempts + 1);
        });
        stats[outcome]++;
      }
    } finally {
      this.running = false;
    }
    return stats;
  }

  private async process(row: OutboxRow, now: Date, warnHeader: () => void): Promise<keyof FlushStats> {
    const attempts = row.attempts + 1;
    const to = await this.store.recipient(row.userId);
    if (!to.email || !EMAIL_RE.test(to.email)) {
      await this.store.markFinal(row.id, 'skipped', attempts, to.email ? 'invalid email address' : 'no email address');
      return 'skipped';
    }

    const isReceipt = RECEIPT_KINDS.includes(row.kind);
    if (isReceipt && !this.settings.header) {
      warnHeader();
      await this.store.markRetry(row.id, row.attempts, new Date(now.getTime() + HEADER_WAIT_MS), 'invoice header not set', row.keyVersion);
      return 'retried';
    }

    const built = await this.build(row, to);
    if ('error' in built) {
      await this.store.markFinal(row.id, 'failed', attempts, built.error);
      return 'failed';
    }

    const { subject, html, text } = renderEmail(built.ctx, { webOrigin: this.settings.webOrigin, header: this.settings.header });
    const idempotencyKey = row.keyVersion > 0 ? `${row.idemKey}#v${row.keyVersion}` : row.idemKey;
    const result = await this.sender.send({ to: to.email, subject, html, text, idempotencyKey, attachments: built.attachments });
    const who = emailHash(to.email);

    if (result.ok) {
      await this.store.markSent(row.id, result.id, now);
      this.logger.log(`Email sent: ${row.kind} ${row.idemKey} to ${who} (${result.id})`);
      return 'sent';
    }
    if (result.retry === 'never' || attempts >= MAX_ATTEMPTS) {
      await this.store.markFinal(row.id, 'failed', attempts, result.error);
      this.logger.error(`Email failed for good: ${row.kind} ${row.idemKey} to ${who}: ${result.error}`);
      return 'failed';
    }
    this.logger.warn(`Email will retry: ${row.kind} ${row.idemKey} to ${who}: ${result.error}`);
    return this.retry(row, now, result, attempts);
  }

  private async retry(
    row: OutboxRow,
    now: Date,
    r: { error: string; retry?: string; retryAfterSeconds?: number; notSent?: true },
    attempts: number,
  ): Promise<keyof FlushStats> {
    if (attempts >= MAX_ATTEMPTS) {
      await this.store.markFinal(row.id, 'failed', attempts, r.error);
      return 'failed';
    }
    const next =
      r.retry === 'tomorrow'
        ? nextUtcMidnight(now)
        : new Date(now.getTime() + (r.retryAfterSeconds ? r.retryAfterSeconds * 1000 : Math.min(BASE_BACKOFF_MS * 2 ** (attempts - 1), MAX_BACKOFF_MS)));
    await this.store.markRetry(row.id, attempts, next, r.error, r.notSent ? row.keyVersion + 1 : row.keyVersion);
    return 'retried';
  }

  private async build(row: OutboxRow, to: Recipient): Promise<{ ctx: EmailCtx; attachments?: EmailAttachment[] } | { error: string }> {
    const p = row.payload as Record<string, any>;
    const name = to.name?.split(/\s+/)[0] || null;
    switch (row.kind) {
      case 'premium_welcome':
      case 'receipt': {
        const invoice = await this.store.invoice(String(p.invoiceNo ?? ''));
        if (!invoice) return { error: `invoice ${p.invoiceNo} not found` };
        const pdf = await renderInvoicePdf(invoice, this.settings.header!, to);
        return { ctx: { kind: row.kind, name, invoice }, attachments: [{ filename: `Invoice-${invoice.invoiceNo}.pdf`, content: pdf }] };
      }
      case 'payment_failed':
        return { ctx: { kind: 'payment_failed', name, amount: Number(p.amount) || 0, triedOn: String(p.triedOn) } };
      case 'intro_ending':
        return { ctx: { kind: 'intro_ending', name, chargeOn: String(p.chargeOn), fullPrice: Number(p.fullPrice) || 0 } };
      case 'cancelled':
        return { ctx: { kind: 'cancelled', name, endsOn: String(p.endsOn) } };
      default:
        return { error: `unknown email kind ${String(row.kind)}` };
    }
  }
}
