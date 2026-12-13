import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EMAIL_STORE, type EmailKind, type EmailStore } from './email-store.js';
import { EmailService } from './email.service.js';
import { buildInvoice, emailKindFor, isInvoiceable } from './invoice-builder.js';

export interface ReceiptSweepSettings {
  /** RECEIPTS_SINCE: payments before this time never get a receipt. null = sweep off. */
  since: Date | null;
  enabled: boolean;
}

export const RECEIPT_SWEEP_SETTINGS = Symbol('RECEIPT_SWEEP_SETTINGS');

const LOOKBACK_MS = 3 * 86_400_000;
const BATCH = 50;

type Enqueuer = Pick<EmailService, 'enqueue'> | { enqueue(userId: string, kind: EmailKind, payload: Record<string, unknown>, key: string): Promise<void> };

/**
 * Finds completed PayHere payments with no invoice yet, writes the invoice row, and queues the
 * receipt email. Payments are marked completed in many places (webhook, token charges, renewals,
 * reconciliation), so one sweep over `orders` catches them all.
 */
@Injectable()
export class ReceiptSweep {
  private readonly logger = new Logger(ReceiptSweep.name);
  private running = false;

  constructor(
    @Inject(EMAIL_STORE) private readonly store: EmailStore,
    @Inject(EmailService) private readonly email: Enqueuer,
    @Inject(RECEIPT_SWEEP_SETTINGS) private readonly settings: ReceiptSweepSettings,
  ) {}

  @Cron('0 * * * * *')
  async tick(): Promise<void> {
    if (!this.settings.enabled) return;
    await this.run().catch((err) => this.logger.error(`Receipt sweep failed: ${err instanceof Error ? err.message : String(err)}`));
  }

  /** Returns the number of new invoices. */
  async run(now: Date = new Date()): Promise<number> {
    if (!this.settings.since || this.running) return 0;
    this.running = true;
    try {
      const since = new Date(Math.max(this.settings.since.getTime(), now.getTime() - LOOKBACK_MS));
      const orders = await this.store.uninvoicedOrders(since, BATCH);
      let made = 0;
      for (const o of orders) {
        if (!isInvoiceable(o)) continue;
        const sub = await this.store.subscriptionFacts(o.subscriptionId, o.userId);
        const invoice = buildInvoice(o, sub, o.createdAt);
        if (!(await this.store.insertInvoice(invoice))) continue;
        made++;
        await this.email.enqueue(o.userId, emailKindFor(o), { invoiceNo: invoice.invoiceNo }, `receipt/${o.orderId}`);
        this.logger.log(`Invoice ${invoice.invoiceNo} written for user ${o.userId}`);
      }
      return made;
    } finally {
      this.running = false;
    }
  }
}
