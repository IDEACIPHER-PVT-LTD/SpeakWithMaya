# Notifications Phase 3 Part C1: billing email and PDF invoices — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every PayHere payment produces an invoice row and a receipt email with an attached PDF invoice. Payment failed, intro price ending and cancelled also go out by email. All emails are sent through Resend's HTTP API.

**Architecture:** A new `src/email/` module with five parts:
- **Outbox:** every email is queued as an `email_outbox` row (migration 040) with a unique idempotency key. A worker cron (every minute) resolves the address from `profiles.email`, renders the template, attaches the PDF for receipts, and sends.
- **Senders:** `ResendEmailSender` (fetch, with the `Idempotency-Key` header), or `FakeEmailSender` by default.
- **Receipt sweep:** a cron finds completed, invoiceable `orders` with no `invoices` row. Payments are completed in 14 places, so one sweep catches them all instead of 14 hooks.
- **Payment events:** payment failed, intro ending and cancelled enqueue through `EmailService.enqueue`.
- **Invoice download:** an owner-only endpoint re-renders the PDF.

**Tech Stack:** NestJS 11, Supabase, vitest, pdfkit 0.21.0, Resend REST API (`docs/facts.md`).

**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part C: Sender, Templates, Receipts and invoices). Layouts come from the canvas boards EmailPremium, EmailReceipt, EmailBilling and InvoicePdf (artifact 22d2e1d8…).

## Global Constraints

- **Provider:** Resend HTTP API, not SMTP (user decision, 2026-12-13). Settings: `RESEND_API_KEY`, `EMAIL_FROM`, and `EMAIL_SENDER=resend` to switch it on. Anything else uses the fake sender.
- **Secrets:** no secret in code, logs or the client. Logs carry `sha256(email).slice(0,12)`, never the address (PDPA).
- **Billing email** is transactional and always sent to any address on file. It ignores quiet hours and caps.
- **Invoice:** English. No VAT fields. PayHere orders only: no telco, no store, no mock gateway. Card-update orders produce no invoice. A pre-auth order is invoiced only when PayHere actually charged it.
- **`invoice_no` = the order id.** The attachment is named `Invoice-<invoice_no>.pdf`. The PDF is not stored.
- **Invoice header:** `INVOICE_COMPANY_NAME`, `INVOICE_POSTAL_ADDRESS` and `SUPPORT_EMAIL`. While any of them is missing, receipts stay queued and the worker logs a warning, so no invoice ever goes out with placeholders.
- **Links and images:** use `NOTIFICATIONS_WEB_ORIGIN` (default `https://app.speakwithmaya.com`). Images are served from the web app at `/email/<name>.png`.
- **User-facing text** says "Maya", never Google or Gemini.
- **Do NOT run Playwright.** Tests are deterministic, with no network.

## Review Focus

1. **The same order seen twice** (sweep overlap, or a webhook retried) → one invoice and one email. Guarded by `order_id` unique and an idempotency key on the outbox.
2. **Learner with no email address** → the outbox row becomes `skipped`, with no retry loop.
3. **Resend 429 `daily_quota_exceeded`** → the row waits until the next 00:00 UTC. **5xx** → retry with backoff. **401/403/422** → `failed`, no retry.
4. **A pre-auth order that wasn't charged** (the first charge is a separate MAYA-SUB-FIRST order) → no invoice for the pre-auth order.
5. **The download endpoint asked for someone else's invoice** → 404, no PDF.

---

### Task 1: pdfkit dependency and facts

**Files:** Modify `maya-backend/package.json`, `docs/facts.md`
- [ ] `npm install pdfkit@0.21.0` and `npm install -D @types/pdfkit`.
- [ ] Record in facts: the version, the API used (`new PDFDocument({size:'A4', margin, compress})`, `.font('Helvetica-Bold')`, `.text`, `.rect().fill`, `doc.end()` with buffered `data` events), and the standard fonts (no embedding).
- [ ] Commit.

### Task 2: Email senders

**Files:** Create `src/email/email-sender.ts`, `src/email/fake-email.sender.ts`, `src/email/resend-email.sender.ts`, `src/email/resend-email.sender.spec.ts`

**Interfaces (produces):**
```ts
interface EmailAttachment { filename: string; content: Buffer }
interface EmailMessage { to: string; subject: string; html: string; text: string; idempotencyKey: string; headers?: Record<string,string>; attachments?: EmailAttachment[] }
type SendResult = { ok: true; id: string } | { ok: false; retry: 'later' | 'tomorrow' | 'never'; retryAfterSeconds?: number; error: string }
interface EmailSender { send(msg: EmailMessage): Promise<SendResult> }
const EMAIL_SENDER: unique symbol
class ResendEmailSender { constructor(apiKey: string, from: string, fetchFn = fetch) }
function createEmailSender(config: ConfigService): EmailSender
```
- [ ] Tests (RED first). Each uses a fake fetch:
  - **request shape:** POST `https://api.resend.com/emails`; `Authorization: Bearer k`; a `User-Agent`; `Idempotency-Key`; body `{from,to:[to],subject,html,text,headers,attachments:[{filename,content:<base64>}]}`.
  - **200 `{id}`** → `{ok:true,id}`.
  - **429 with `daily_quota_exceeded`** → `retry:'tomorrow'`.
  - **429 rate limit** with `retry-after: 3` → `retry:'later', retryAfterSeconds:3`.
  - **409 `concurrent_idempotent_requests`** → `later`.
  - **500 and 503** → `later`.
  - **401, 403, 422, and 400 validation** → `never`.
  - **fetch throws** → `later`.
- [ ] Implement. FakeEmailSender keeps `sent[]`. Outside production, it also writes `<idempotencyKey>.html` plus attachments to `.tmp/emails/`.
- [ ] Commit.

### Task 3: Migration 040 and the email store

**Files:** Create `src/database/040_email_outbox_and_invoices.sql`, `src/email/email-store.ts`, `email-store.memory.ts`, `email-store.supabase.ts`, plus specs.

Tables (RLS on, no policies, safe to re-run):
- **`email_outbox`:** `id`, `user_id`, `kind`, `idem_key` (unique), `payload` jsonb, `status` ('queued','sent','failed','skipped'), `attempts`, `next_attempt_at`, `provider_id`, `last_error`, `created_at`, `sent_at`. Index on `(status, next_attempt_at)`.
- **`invoices`:** `id`, `user_id`, `invoice_no` (unique), `order_id` (unique), `items` jsonb, `amount`, `currency`, `paid_at`, `card_brand`, `card_last4`, `payhere_payment_id`, `period_start` date null, `period_end` date null, `next_payment` date null, `created_at`.

**Interfaces (produces):**
```ts
type EmailKind = 'premium_welcome' | 'receipt' | 'payment_failed' | 'intro_ending' | 'cancelled'
interface OutboxRow { id; userId; kind: EmailKind; idemKey; payload: Record<string, unknown>; status; attempts; nextAttemptAt: Date }
interface InvoiceRow { userId; invoiceNo; orderId; items: InvoiceItem[]; amount: number; currency: 'LKR'; paidAt: Date; cardBrand: string|null; cardLast4: string|null; payherePaymentId: string|null; periodStart: string|null; periodEnd: string|null; nextPayment: string|null }
interface InvoiceItem { label: string; period: string|null; qty: number; amount: number }
interface EmailStore {
  enqueue(row: {userId; kind; idemKey; payload}): Promise<boolean>   // false = idemKey already queued
  due(now: Date, limit: number): Promise<OutboxRow[]>
  markSent(id, providerId, now): Promise<void>
  markRetry(id, nextAttemptAt: Date, error: string): Promise<void>
  markFinal(id, status: 'failed'|'skipped', error: string): Promise<void>
  insertInvoice(inv: InvoiceRow): Promise<boolean>                    // false = order already invoiced
  invoice(invoiceNo: string): Promise<InvoiceRow|null>
  recipient(userId): Promise<{email: string|null; name: string|null; phone: string|null}>
  uninvoicedOrders(since: Date, limit: number): Promise<OrderFacts[]>
  subscriptionFacts(subscriptionId|null, userId): Promise<{nextBillingDate: string|null; cardMasked: string|null; method: string|null} | null>
}
```
- [ ] **Memory store tests:** enqueue dedupes on idemKey; due returns only queued rows with `nextAttemptAt <= now`, oldest first; insertInvoice dedupes on orderId.
- [ ] **Supabase store tests** (fakeDb proxy as in inbox-store.supabase.spec):
  - enqueue with a unique violation (23505) → false;
  - due filters `status=queued` and `next_attempt_at<=now`;
  - uninvoicedOrders selects completed orders since the cutoff.
- [ ] Implement, then commit.

### Task 4: Invoice builder (pure)

**Files:** Create `src/email/invoice-builder.ts` + spec

**Interfaces:**
```ts
interface OrderFacts { id; userId; orderId: string; orderType: string; gateway: string; status: string; amountLkr: number; hintsCredited: number; minutesCredited: number; subscriptionId: string|null; createdAt: Date; payherePaymentId: string|null; rawPayload: any }
function isInvoiceable(o: OrderFacts): boolean
function buildInvoice(o: OrderFacts, sub: SubFacts|null, paidAt: Date): InvoiceRow
function emailKindFor(o: OrderFacts): 'premium_welcome' | 'receipt'
```
Rules:
- **Invoiceable:** status `completed`; gateway starts with `payhere`; amount > 0; not `MAYA-CARD-UPDATE`. A `MAYA-PREAUTH` order counts only when `rawPayload.payhere_amount >= amount`.
- **Item label:**
  - subscription: `Premium, monthly`, plus ` (renewal)` when order_type is `subscription_renewal`;
  - hint pack: `Hint pack, N hints` (hintsCredited, else `rawPayload.checkout.hints`);
  - talk time: `Extra talk time, N minutes` (`MAYA-TOPUP` or `add_on_topup`).
- **Period** (subscriptions only): Colombo date of paidAt → nextBillingDate minus 1 day, formatted `13 Dec 2026 to 12 Jan 2027`. `nextPayment` = nextBillingDate.
- **Card:** brand from `rawPayload.method` or `sub.method` (VISA→Visa, MASTER→Mastercard, AMEX→Amex, else Card). last4 = the last 4 digits of `rawPayload.card_no` or `sub.cardMasked`.
- **Email kind:** `premium_welcome` for `subscription_new` and `subscription_upgrade`; `receipt` otherwise.
- [ ] Tests: one per rule above, including an uncharged pre-auth order and a charged pre-auth order. Then implement, then commit.

### Task 5: PDF invoice

**Files:** Create `src/email/invoice-pdf.ts` + spec
`function renderInvoicePdf(inv: InvoiceRow, header: InvoiceHeader, billedTo: {name; email; phone}, opts?: {compress?: boolean}): Promise<Buffer>`
- [ ] The test renders with `compress:false` and checks:
  - the buffer starts with `%PDF`;
  - it contains the invoice no., `Paid`, the item label, the formatted total `LKR 1,990.00` and the company name;
  - it does not contain `VAT`.
- [ ] Implement the layout from the InvoicePdf board: logo text, header block, Billed to / Paid with boxes, item table, total, footer. Then commit.

### Task 6: Email templates

**Files:** Create `src/email/templates.ts` + spec
`function renderEmail(kind: EmailKind, ctx: EmailCtx, site: {webOrigin; company: InvoiceHeader|null}): {subject; html; text}`
- The shell is table-based HTML with inline styles: logo, card with a hero image, footer "This is a billing email about your account, so it is always sent." plus the company line.
- **Copy:**
  - `premium_welcome`, `receipt` and `payment_failed` use the board text exactly.
  - `intro_ending` and `cancelled` are drafts in the same shell, marked DRAFT in the gate doc.
  - Every user value is HTML-escaped.
- [ ] Tests:
  - premium_welcome subject and heading `You're on Premium, {name}! 🎉`, and the receipt rows;
  - receipt `Payment received`, with no period row for a hint pack;
  - payment_failed `Pay now` linking to `{origin}/account`;
  - escaping of `<script>` in the name;
  - the text part has no HTML tags.
- [ ] Implement, then commit.

### Task 7: EmailService (enqueue and worker)

**Files:** Create `src/email/email.service.ts` + spec, `src/email/email.module.ts`

```ts
class EmailService {
  enqueue(userId, kind, payload, idemKey): Promise<void>      // never throws
  flush(now = new Date()): Promise<{sent; retried; failed; skipped}>   // @Cron every minute, guarded against overlap
}
```
- **Worker rules:**
  - no address → `skipped`;
  - a receipt kind with the invoice header missing → stays queued, warning logged once per run;
  - receipt kinds load the invoice by `payload.invoiceNo` and attach the PDF;
  - result `later` → retry after `retryAfterSeconds`, else 5 min × 2^attempts (max 6 h);
  - `tomorrow` → the next 00:00 UTC;
  - `never`, or after 8 attempts → `failed`.
- Logs carry the address hash only.
- [ ] Tests with the memory store and a scripted fake sender: one per rule, and two flushes never send the same row twice.
- [ ] Implement, then commit.

### Task 8: Receipt sweep

**Files:** Create `src/email/receipt-sweep.ts` + spec
`class ReceiptSweep { run(now): Promise<number> }`, with `@Cron` every minute.
- It is off unless `RECEIPTS_SINCE` (an ISO time) is set, so a deploy never sends receipts for old payments. Cutoff = max(RECEIPTS_SINCE, now − 3 days).
- For each order:
  - skip it unless `isInvoiceable`;
  - load the subscription facts and `buildInvoice`;
  - `insertInvoice`; if that returns true → enqueue `emailKindFor` with `{invoiceNo}`, key `receipt/<orderId>`.
- [ ] Tests:
  - unset `RECEIPTS_SINCE` → nothing;
  - an invoiceable order → one invoice and one outbox row;
  - a second run → nothing new;
  - a card-update order → nothing.
- [ ] Implement, then commit.

### Task 9: Payment-event hooks

**Files:** Modify `notification-triggers.ts` (or payhere.service `notifyPaymentFailed`), `notification-scheduler.ts` (intro_ending), `payhere.service.ts` cancelSubscription, the modules.
- **payment_failed:** `{plan:'Premium, monthly', amount, triedOn}`, key `payment_failed/<episode>`.
- **intro_ending:** when the scheduler delivers the `intro_ending` row → `{date, fullPrice}`, key `intro_ending/<sub id>`.
- **cancelled:** after cancel succeeds → `{endsOn}`, key `cancelled/<sub id>/<endsOn>`.
- [ ] One test per hook (spy EmailService, RED first). Then implement, then commit.

### Task 10: Invoice download endpoint

**Files:** Create `src/email/invoices.controller.ts` + spec
- `GET /v1/billing/invoices/:invoiceNo.pdf`, behind the existing auth guard.
  - The learner's own invoice → 200 `application/pdf`, `Content-Disposition: attachment; filename="Invoice-<no>.pdf"`.
  - Anyone else's → 404.
  - Invoice header missing → 503.
- [ ] Tests, implement, commit.

### Task 11: Email images and the gate doc

- [ ] Resize `maya-celebrate.png`, `mayathumb.png` and `maya-payment-confirming.png` to ≤ 400 px tall with `sips`, into `maya-frontend/public/email/{celebrate,thumb,payment}.png`.
- [ ] Write `docs/gates/notifications-phase-3c1.md`: what was built, settings and deploy order, the draft copy table, rulings, checks.
- [ ] Final checks: the backend suite, `tsc`, and lint on the changed files.
- [ ] Commit.
