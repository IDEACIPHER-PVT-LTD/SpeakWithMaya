import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PlanCatalogService } from '../billing/plan-catalog.service.js';
import { STARTER_HINTS_PER_CALL } from '../billing/plan-rules.js';
import { STARTER_DAILY_MINUTES } from '../notifications/catalogue-schedule.js';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'node:crypto';
import { EMAIL_SENDER, type EmailAttachment, type EmailSender } from './email-sender.js';
import { EMAIL_STORE, MARKETING_CATEGORY, RECEIPT_KINDS, type EmailKind, type EmailStore, type OutboxRow, type OutboxStatus, type Recipient } from './email-store.js';
import { DEFAULT_FROM, FROM_FOR_KIND, type FromAddress } from './email-from.js';
import { signToken } from './link-token.js';
import { renderInvoicePdf, type InvoiceHeader } from './invoice-pdf.js';
import { renderEmail, type EmailCtx, type WelcomeOffer } from './templates.js';

export interface EmailSettings {
  webOrigin: string;
  /** Company name, postal address and support email for invoices; null until all three are set. */
  header: InvoiceHeader | null;
  /** false turns the cron off (tests, local runs). The service still works when called. */
  workerEnabled?: boolean;
  /** Public API origin: confirm and unsubscribe links point here. */
  apiOrigin: string;
  /** HMAC secret for confirm and unsubscribe links. */
  linkSecret: string;
  /** Resend webhook signing secret (`whsec_…`); null until set, and the webhook answers 503. */
  webhookSecret?: string | null;
  /** The address each kind of email comes from; defaults to the speakwithmaya.com addresses. */
  from?: Record<FromAddress, string>;
}

export const EMAIL_SETTINGS = Symbol('EMAIL_SETTINGS');

const BATCH = 25;
const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 6 * 3_600_000;
const HEADER_WAIT_MS = 15 * 60_000;
const MARKETING_CAP = 2;
const MARKETING_WINDOW_MS = 7 * 86_400_000;
const CONFIRM_LINK_MS = 30 * 86_400_000;
const COLOMBO_OFFSET_MS = 330 * 60_000;
const QUIET_FROM = 21;
const QUIET_UNTIL = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Sri Lankan learners (phone +94) are not asked to confirm their email: they signed in with an SMS
 * code. Everyone else (Maya abroad, with a trial instead of Starter) confirms before marketing email.
 */
export function needsEmailConfirmation(to: { phone: string | null }): boolean {
  return !(to.phone ?? '').replace(/\s+/g, '').startsWith('+94');
}

/** What Starter includes, as the plans endpoint lists it. */
const STARTER_FEATURES = [
  `${STARTER_DAILY_MINUTES} minutes of talking with Maya every day`,
  `${STARTER_HINTS_PER_CALL} hints in every call`,
  'Level 1 of the roadmap',
  'Voice captions',
];

/** First 12 hex chars of sha256(lowercased address): lets logs follow one address without holding it. */
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12);
}

/** One welcome email per learner and address, whichever path queues it first. */
function welcomeKey(userId: string, email: string): string {
  return `welcome/${userId}/${emailHash(email)}`;
}

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** During quiet hours (21:00–08:00 Colombo, which has no daylight saving) the next 08:00 there; otherwise null. */
export function quietUntil(now: Date): Date | null {
  const local = new Date(now.getTime() + COLOMBO_OFFSET_MS);
  const hour = local.getUTCHours();
  if (hour >= QUIET_UNTIL && hour < QUIET_FROM) return null;
  const day = local.getUTCDate() + (hour >= QUIET_FROM ? 1 : 0);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), day, QUIET_UNTIL) - COLOMBO_OFFSET_MS);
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
    /** Premium prices for the welcome offer. Without it the offer is left out (never a price we could not read). */
    @Optional() private readonly plans?: Pick<PlanCatalogService, 'getPremiumConfig'>,
  ) {}

  /** Queues one email. The same key never queues twice. Never throws: billing flows must not fail on email. */
  /** How many emails whose key starts with `prefix` are queued, sent, skipped or failed. */
  outboxStats(prefix: string): Promise<Record<OutboxStatus, number>> {
    return this.store.statusCounts(prefix);
  }

  async enqueue(userId: string, kind: EmailKind, payload: Record<string, unknown>, idemKey: string): Promise<void> {
    try {
      const added = await this.store.enqueue({ userId, kind, idemKey, payload });
      if (added) this.logger.log(`Email queued: ${kind} ${idemKey}`);
    } catch (err) {
      this.logger.error(`Email enqueue failed (${kind} ${idemKey}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * A new or changed address: forget its confirmation and bounce, and send the welcome email (once
   * per address). A learner still in onboarding gets it later, from onboardingFinished().
   */
  async addressChanged(userId: string, email: string, opts: { sendWelcome?: boolean } = {}): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return;
    try {
      await this.store.resetAddressState(userId);
    } catch (err) {
      this.logger.error(`Email address reset failed for ${emailHash(clean)}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (opts.sendWelcome === false) return;
    await this.enqueue(userId, 'welcome', {}, welcomeKey(userId, clean));
  }

  /** Onboarding just finished: the welcome email for the learner's address (still once per address). */
  async onboardingFinished(userId: string, email: string): Promise<void> {
    const clean = email.trim().toLowerCase();
    if (!EMAIL_RE.test(clean)) return;
    await this.enqueue(userId, 'welcome', {}, welcomeKey(userId, clean));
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

    if (to.bouncedAt) {
      await this.store.markFinal(row.id, 'skipped', attempts, 'bounced');
      return 'skipped';
    }
    const category = MARKETING_CATEGORY[row.kind];
    if (category) {
      const hold = quietUntil(now);
      if (hold) {
        await this.store.markRetry(row.id, row.attempts, hold, 'quiet hours', row.keyVersion);
        return 'retried';
      }
      const reason = !to.confirmedAt && needsEmailConfirmation(to)
        ? 'not confirmed'
        : (await this.store.isUnsubscribed(row.userId, category))
          ? 'unsubscribed'
          : (await this.store.marketingSentSince(row.userId, new Date(now.getTime() - MARKETING_WINDOW_MS))) >= MARKETING_CAP
            ? 'marketing cap'
            : null;
      if (reason) {
        await this.store.markFinal(row.id, 'skipped', attempts, reason);
        return 'skipped';
      }
    }

    const isReceipt = RECEIPT_KINDS.includes(row.kind);
    if (isReceipt && !this.settings.header) {
      warnHeader();
      await this.store.markRetry(row.id, row.attempts, new Date(now.getTime() + HEADER_WAIT_MS), 'invoice header not set', row.keyVersion);
      return 'retried';
    }

    const built = await this.build(row, to, now);
    if ('error' in built) {
      await this.store.markFinal(row.id, 'failed', attempts, built.error);
      return 'failed';
    }

    const { subject, html, text } = renderEmail(built.ctx, { webOrigin: this.settings.webOrigin, header: this.settings.header });
    const idempotencyKey = row.keyVersion > 0 ? `${row.idemKey}#v${row.keyVersion}` : row.idemKey;
    const result = await this.sender.send({ from: (this.settings.from ?? DEFAULT_FROM)[FROM_FOR_KIND[row.kind]], to: to.email, subject, html, text, idempotencyKey, headers: built.headers, attachments: built.attachments });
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

  /** Starter learners see their plan and, while it applies, the first-time Premium offer. */
  private async welcomePlan(userId: string): Promise<{ starter: string[] | null; offer: WelcomeOffer | null }> {
    const facts = await this.store.welcomeFacts(userId);
    if (facts.paid) return { starter: null, offer: null };
    let offer: WelcomeOffer | null = null;
    if (facts.introOfferAvailable && this.plans) {
      const cfg = await this.plans.getPremiumConfig().catch(() => null);
      const percent = cfg && cfg.priceLkr > 0 ? Math.round((1 - cfg.introPriceLkr / cfg.priceLkr) * 100) : 0;
      if (cfg && percent > 0 && cfg.introMonths > 0) {
        offer = { percent, introPrice: cfg.introPriceLkr, price: cfg.priceLkr, introMonths: cfg.introMonths, hints: cfg.hintsPerPeriod };
      }
    }
    return { starter: STARTER_FEATURES, offer };
  }

  private link(path: 'confirm' | 'unsubscribe', token: string): string {
    return `${this.settings.apiOrigin}/v1/email/${path}?token=${encodeURIComponent(token)}`;
  }

  private async build(
    row: OutboxRow,
    to: Recipient,
    now: Date,
  ): Promise<{ ctx: EmailCtx; attachments?: EmailAttachment[]; headers?: Record<string, string> } | { error: string }> {
    const p = row.payload as Record<string, any>;
    const name = to.name?.split(/\s+/)[0] || null;
    const category = MARKETING_CATEGORY[row.kind];
    // Unsubscribe links never expire: an old email's link must still work.
    const unsubscribeUrl = category ? this.link('unsubscribe', signToken(this.settings.linkSecret, { u: row.userId, p: 'unsub', c: category })) : '';
    const headers = category ? { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined;
    switch (row.kind) {
      case 'welcome': {
        if (!needsEmailConfirmation(to)) return { ctx: { kind: 'welcome', name, ...(await this.welcomePlan(row.userId)), confirmUrl: null } };
        const exp = Math.floor((now.getTime() + CONFIRM_LINK_MS) / 1000);
        const token = signToken(this.settings.linkSecret, { u: row.userId, p: 'confirm', h: emailHash(to.email!), exp });
        return { ctx: { kind: 'welcome', name, starter: null, offer: null, confirmUrl: this.link('confirm', token) } };
      }
      case 'weekly_report':
        return { ctx: { kind: 'weekly_report', name, days: Number(p.days) || 0, minutes: Number(p.minutes) || 0, xp: Number(p.xp) || 0, unsubscribeUrl }, headers };
      case 'week_away':
        return { ctx: { kind: 'week_away', name, streak: Number(p.streak) || 0, unsubscribeUrl }, headers };
      case 'something_new':
        return { ctx: { kind: 'something_new', name, unsubscribeUrl }, headers };
      case 'admin_news':
      case 'admin_offer': {
        const title = String(p.title ?? '').trim();
        const body = String(p.body ?? '').trim();
        if (!title || !body) return { error: 'message has no text' };
        return { ctx: { kind: row.kind, name, title, body, link: typeof p.link === 'string' ? p.link : null, unsubscribeUrl }, headers };
      }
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
