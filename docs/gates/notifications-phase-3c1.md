# Gate: Notifications Phase 3, Part C1 (billing email and PDF invoices)

**Branch:** `feat/notifications-foundations` (merged into `development`, PR #49)
**Plan:** `docs/superpowers/plans/2026-12-13-notifications-phase-3c1-billing-email.md`
**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part C)
**Status: APPROVED by the product owner on 2026-12-14.** Merged into `development` in PR #49. Nothing has been sent for real yet.

## What was built

| Item | What it does |
|---|---|
| Resend sender | Sends through Resend's HTTP API (`api.resend.com/emails`) with your API key. Each email carries an Idempotency-Key, so Resend won't send the same email twice. |
| Fake sender | Used until real sending is switched on. Sends nothing. With `EMAIL_PREVIEW=on` it writes each email (HTML + PDF) to `maya-backend/.tmp/emails/` so you can open it. |
| Email outbox (migration 040) | Every email is first saved as a row, then a worker sends due rows every minute. Rate limits and provider errors are retried with growing waits; a used-up daily quota waits until 00:00 UTC (05:30 Sri Lanka). Wrong key or unverified domain fails at once. Gives up after 8 tries. |
| Invoices (migration 040) | One row per PayHere payment. The invoice number is the order id. Written once per order, never twice. |
| Receipt sweep | Every minute, finds completed PayHere payments with no invoice, writes the invoice and queues the email. One place catches all 14 places where payments complete (checkout, saved-card charges, renewals, retries, reconciliation). |
| PDF invoice | A4, English, from the canvas "PDF invoice" board. Drawn when sent and not stored. Attached as `Invoice-<no>.pdf`. |
| Welcome to Premium email | First Premium payment: board text, receipt rows, PDF attached. |
| Receipt email | Renewals, hint packs, extra talk time: board text, PDF attached. |
| Payment failed email | Board text, with a "Pay now" button to Account. One per failed charge, however often it is retried. |
| Intro price ending email | 5 days before the first full-price charge, alongside the push and in-app item. **Draft text.** |
| Cancelled email | When a learner cancels. **Draft text.** |
| Invoice download | `GET /v1/billing/invoices/<no>.pdf` for the signed-in owner only. Anyone else gets "not found". |
| Email pictures | `maya-frontend/public/email/{celebrate,thumb,payment}.png`, served by the web app at `/email/...`. |

## Draft text: approved by the user on 2026-12-14

| Email | Subject | Heading and body |
|---|---|---|
| Intro price ending | Your Premium price changes on {date} | **Your intro price ends soon.** From {date}, Premium is {price} a month. You don't need to do anything to keep practising. Button: See my plan |
| Cancelled | Your Premium is cancelled | **Your Premium is cancelled.** You keep Premium until {last day}. After that you're on Starter, and you can still practise with Maya every day. Button: See my plan |

Subjects for the three emails with boards (the boards show no subject):
- Welcome: "You're on Premium 🎉"
- Receipt: "Your Maya receipt {no}"
- Payment failed: "Payment failed: we couldn't renew your Premium"

## Settings (backend `.env`; you set these, never in chat)

| Setting | Value |
|---|---|
| `EMAIL_SENDER` | `resend` to send for real. Anything else uses the fake sender. |
| `RESEND_API_KEY` | Your Resend API key. |
| Sender addresses | No setting needed: each email comes from its own `speakwithmaya.com` address (see "Sender addresses" below). `speakwithmaya.com` must be verified in Resend. Optional: `EMAIL_FROM_NAME` (default `Maya`), `EMAIL_FROM_DOMAIN` (default `speakwithmaya.com`), or one whole address with `EMAIL_FROM_ACCOUNT`, `_BILLING`, `_NOTIFICATIONS`, `_VERIFICATION`, `_NEWSLETTER`, `_MARKETING`. `EMAIL_FROM` is no longer used. |
| `INVOICE_COMPANY_NAME` | Company name on invoices and email footers. |
| `INVOICE_POSTAL_ADDRESS` | Postal address. Use `\n` between lines; they show joined by commas. |
| `SUPPORT_EMAIL` | Shown on the invoice and used for "Contact us". |
| `RECEIPTS_SINCE` | ISO time, e.g. `2026-12-20T00:00:00+05:30`. Payments before it never get a receipt. **Until it is set, no receipts are made.** |
| `EMAIL_WORKER` | `off` stops the email worker and the receipt sweep. |
| `EMAIL_PREVIEW` | `on` (local only) saves each fake-sent email to `.tmp/emails/`. Leave unset on servers: previews hold learners' addresses and invoices. |
| `NOTIFICATIONS_WEB_ORIGIN` | Already used by push. Links and pictures in email use it. Default `https://app.speakwithmaya.com`. |

Emails "sent" by the fake sender are marked sent and never re-sent. So switch on Resend in the same deploy that runs migration 040, or set `EMAIL_WORKER=off` until you do.

While any of the three invoice header settings is missing, receipts wait in the outbox and the log warns every minute. Payment-failed, intro-ending and cancelled emails still go out.

## Deploy order

1. In Resend: verify the sending subdomain (DNS records at Namecheap), then create the API key.
2. Run `maya-backend/src/database/040_email_outbox_and_invoices.sql` on production, after 035–039.
3. Deploy the web app, so `/email/*.png` exists before the first email.
4. Set the settings above, with `RECEIPTS_SINCE` = the deploy time, then deploy the backend.
5. Make one small real payment (e.g. a hint pack) and check the email and PDF.

## Rulings made while building

- **Billing emails are English**, like the boards and the invoice. The spec says email follows the learner's language: Sinhala versions can be added if you want them.
- **Migration numbering:** 040 is the outbox and invoices. The spec had 040 for the email-confirm fields; those move to 041 in Part C2.
- **Receipts come from a sweep over `orders`**, not from hooks in the webhook: payments complete in 14 places. Cost: up to about a minute's delay.
- **Invoice time = the order's created time.** That is exact for saved-card charges and a few minutes early for checkout payments.
- **"[PREMIUM MINUTES]" on the Premium board became "Unlimited talk time with Maya"**, because Premium has unlimited minutes in `plan-rules.ts`.
- **Retry keys:** when Resend definitely refuses a send (quota or rate limit), the retry uses a new key version (`<key>#v1`). That stops Resend replaying a remembered refusal. After a network error or a Resend error the email may have gone out, so the key stays the same.
- **A pre-auth order gets an invoice only when PayHere charged the full amount on it.** Otherwise the separate first-charge order carries the invoice.
- **Card updates, telco, app-store and mock payments get no invoice.**
- **Cancelled email:** once per subscription, and only when it wasn't already cancelled. Last Premium day = next billing date minus one day.
- **The invoice download route is registered in the payments module**, which already has sign-in, so the email module stays free of the auth module.
- **Formatting:** the new files follow the style of the code around them. The backend has no ESLint config, and Prettier already flags 47 existing files in notifications and payments.

## Fixed in the final self-review

- **PayHere-managed renewals had no receipts.** The webhook's renewal order is saved without an order id, and the sweep skipped such rows. They now get invoice number `PH-<PayHere payment id>`. Test: `email-store.supabase.spec` "gives a PayHere-managed renewal… a PH-<payment id> number", RED → GREEN.
- **Email previews on disk were on whenever `NODE_ENV` was not `production`.** On a server without that setting, learners' emails and invoices would have piled up in `.tmp/emails/`. They are now opt-in with `EMAIL_PREVIEW=on`. Test: `email.module.spec` "are off unless EMAIL_PREVIEW=on", RED → GREEN.

The final review was a self-review by the author, not a fresh reviewer.

## Checks

- Backend vitest: **708 passed, 4 skipped** (74 files).
- `tsc --noEmit`: no new errors. The old errors in `src/live` and `src/sessions` specs remain.
- Boot check: the backend started on port 3999 with `.env.localdb`, the fake senders and `EMAIL_WORKER=off`. The email module loaded with the fake sender. `GET /v1/billing/invoices/X.pdf` without sign-in → 401. The process was stopped afterwards.
- Visual checks:
  - the sample invoice PDF renders on one A4 page;
  - the Premium welcome and payment-failed emails match their boards (rendered with macOS Quick Look).
- Real database (2026-12-13): migrations 040 and 041 applied to the local database, twice (re-running is safe). The real email store ran against it with a throwaway learner (removed afterwards). All checks passed: outbox queue, retry and duplicate keys; the marketing count; confirm, bounce and reset; matching an address in any case without wildcards; unsubscribe and resubscribe; welcome facts; invoice insert, duplicate refusal and read-back; the receipt-sweep and subscription queries.

## Not done yet

- **No real Resend send:** that waits for your domain and key.
- **Not tested in real mail apps:** the email layout hasn't been checked in Gmail or Outlook.
- **Invoice download in the app:** added later (Account › Invoices, see the Part C2 report).
- **Part C2 (next):** welcome/confirm email, unsubscribe links, weekly report email, a-week-away and something-new emails, the marketing cap, bounces.

## Sender addresses (user decision, 2026-12-14)

| Address | Used for |
|---|---|
| `noreply@speakwithmaya.com` | Account: the welcome email after sign-up (with the confirm link for learners outside Sri Lanka) |
| `billing@speakwithmaya.com` | Premium welcome and receipt (both with the PDF invoice), payment failed, intro price ending, cancelled |
| `notification@speakwithmaya.com` | App notifications by email: weekly report, a week away, something new |
| `verification@speakwithmaya.com` | Codes and verification. The backend sends none today: sign-in codes go by SMS. If Supabase Auth ever sends email, set this as its sender in the Supabase dashboard. |
| `newsletter@speakwithmaya.com` | Newsletters: ready, none built |
| `marketing@speakwithmaya.com` | Promotional campaigns: ready, none built |

Shown as `Maya <address>`. Replies to billing@ and notification@ go to those mailboxes, so they should exist (or forward to support).

