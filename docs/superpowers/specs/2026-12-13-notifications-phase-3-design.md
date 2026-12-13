# Notifications Phase 3: in-app messages, the full catalogue, and email with PDF invoices

Date: 2026-12-13 · Branch: `feat/notifications-foundations` (kept local)

Behaviour source of truth: the Tharindu-approved Claude Doc "How Maya's notifications behave: push, in-app and email" (artifact 1D5F3xDzGoxMHYg3drgkQG).
Approved designs: design canvas https://claude.ai/artifact/5JQpvhzyAaMSYKEPGztj7s (version 1797129629-cfb3). Where this spec and a board disagree on look, the board wins. Where they disagree on behaviour, the approved doc wins.

## Why

Phase 2 sends reminder and streak pushes, but only learners who allowed push see anything. A learner in the app gets nothing, and so does a learner without push permission. Billing events (failed payment, receipt) reach nobody except by SMS. Phase 3 completes the three channels in the approved doc:
- in-app for everyone
- push for timely nudges
- email for reports, win-back and billing

It also adds a receipt with a PDF invoice for every payment.

**Success:**
- Every catalogue notification reaches the learner through the channel the doc names, once.
- A learner who is in the app never gets a push for it.
- Every PayHere payment produces an email with a PDF invoice.

## Goals

1. **In-app channel.** A per-learner message store, plus three surfaces, phone and desktop, exactly as on the canvas:
   - the bell
   - the Home strip on phone and the urgent bar plus "For you" card on desktop
   - the glass toast
2. **Routing by presence.**
   - Learner in the app right now → in-app.
   - Otherwise → push if allowed.
   - Otherwise → waits in-app, and email where the catalogue says so.
   - Opening one marks its twin read.
3. **The rest of the catalogue**, wired to real events, with upgrade nudges and their back-off.
4. **Email.**
   - Templates in Sinhala and English.
   - A sender behind an interface: a fake now, SMTP when the user supplies details.
   - Confirm-your-email, unsubscribe per category, bounce stop, the marketing cap.
5. **Receipts.** An email and an attached PDF invoice for every PayHere payment: first Premium payment, renewal, hint pack, extra talk time.

## Non-goals and anti-goals

- **No Gemma or other AI copy.** All texts are templates with the learner's own numbers.
- **No comeback reward.** The 30-day "Comeback reward" row is dropped; after 30 days of no return, nothing more is sent.
- **No VAT fields** on invoices for now.
- **Telco and app store payments are out of scope:**
  - Ideamart/mSpace payers get no receipts.
  - The "Operator charge failed" row is not built.
  - Apple and Google purchases are not built.
- **No new progress screen.** The weekly report opens the "Your week" sheet or side panel.
- **Anti-goals:**
  - the same message reaching a learner by two channels
  - any message during a live call
  - an upgrade nudge to a Premium learner
  - a price typed into a message (prices always come from the plan catalogue)
  - saying Starter is free

## Constraints

- **Rules from Phase 2 that stay in force:**
  - quiet hours 21:00–08:00 Asia/Colombo for push and email, holding then sending at 08:00, or dropping if expired
  - 2 pushes a day and 5 a week
  - 1 upgrade nudge per 3 days and 2 a week, never on the same day as a practice reminder
  - 3 dismissals in a row → no nudges for 14 days
  - 10% holdout per type
  - back-off after unopened pushes
  - no reminder within 2 hours of practice
  - billing is never limited and cannot be turned off
- **Marketing email:** at most 2 a week. Only to confirmed addresses. Billing email goes to every address that has not bounced.
- **Language (user decision 2026-12-13):**
  - In-app messages (bell, strip, For you, toast, sheets) are shown in Sinhala only, for every learner. The exception is the weekly report card and the Your week view, which stay in English as on the canvas.
  - The weekly XP comes from the shared `computeXpByUser` with a 7-day start, so it always matches the leaderboard and the level badge. There is no new per-session XP column.
  - Push notifications use Maya's spoken Sinhala-English mix, for example "අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀". This is one text per type, not a choice per learner.
  - Email follows the learner's language (`languageOf`) until the user says otherwise.
  - The invoice PDF is English.
  - The Sinhala texts come from the user. Until they arrive, the English draft from the canvas is used, and a test lists every missing key.
- **Naming:** user-facing text says "Maya" or "Maya's AI", never Google or Gemini.
- **Secrets and privacy:** no secrets in the client; SMTP credentials only in backend env. PDPA: an email address is personal data, so logs keep the address hash, not the address.
- **Deploy order:** new migrations (039+) run on production before the backend deploy, as with 035–038.
- **Design truth:** copy and layout come from the canvas boards; nothing else is invented.

## Approaches considered

**In-app delivery**
- **(a) The client polls `GET /inbox` on focus and on a timer.** Simple, but slow to show live moments and blind to presence.
- **(b) Use the existing `/events` WebSocket** (`EventsService.notifyUser`) to push a `notification.new` event and to know who is online, with `GET /inbox` for the initial load. **Chosen:** the socket already authenticates, is per-user, and keeps itself alive. Presence is `socketsOf(userId)?.size > 0`.
- **(c) Firebase in-app messaging.** It would put learner data in another vendor and can't follow our caps. Rejected.

**Email rendering**
- **(a) Hand-written table HTML from TypeScript template functions.**
- **(b) MJML or React Email.**
- **(c) Provider templates.**

**Chosen: (a).** It needs no new build step, it is easy to test for exact strings, and it keeps the copy next to `messages.ts`. Templates use tables and inline styles so Gmail and Outlook render them.

**PDF invoice**
- **(a) pdfkit**, drawing the A4 layout in code.
- **(b) Headless Chrome** printing HTML. Heavy in the container and slow.

**Chosen: (a) pdfkit.** The version and API are to be recorded in `docs/facts.md` before use. The invoice is English (user decision), so no Sinhala font is embedded.

## Design

### Part A: in-app channel (build first)

**Data, migration 039: `notification_inbox`**
- columns: `id`, `user_id`, `type`, `category`, `surface` ('urgent' | 'foryou' | 'toast' | 'bell'), `priority` int, `title`, `body` (rendered in the learner's language at creation), `action` (jsonb: `{kind, target}`), `group_key`, `created_at`, `read_at`, `dismissed_at`, `resolved_at`, `expires_at`
- index on `(user_id, created_at desc)`
- rows older than 30 days are deleted by the scheduler
- `group_key` is the same value as the push tag (`maya-<type>`, plus an id where needed). That is how opening the push marks the inbox item read, and the reverse.

**Surfaces**
- **Bell:** every item from the last 30 days, newest first, grouped Today / Earlier.
  - The unread count is the badge.
  - "Mark all as read".
  - Footer: "Messages stay here for 30 days."
- **Urgent:**
  - Types: `payment_failed`, `maintenance`.
  - Phone: the top position of the strip. Desktop: the full-width bar under the header.
  - No dismiss. The item leaves when `resolved_at` is set (payment settles, maintenance window ends).
- **For you:**
  - Types: `weekly_report`, `back_on_starter`, `hints_low`, and the in-app upgrade nudges.
  - Phone: the strip after any urgent item. Desktop: the card beside the hero, with arrows and dots.
  - At most 3 waiting, chosen by priority, then newest. ✕ sets `dismissed_at`.
  - Dismissing an upgrade nudge feeds the Phase 2 offer back-off.
- **Toast:**
  - Types: live moments while the learner is in the app, such as a streak milestone, daily goal done, first call done, level complete or XP milestone.
  - Phone: top. Desktop: bottom right.
  - Hides after 4 s. Never during a call: it queues until the call screen closes.
  - Also recorded in the bell.
- **Bell only:** `new_conversations`, `level_complete` (after its toast), and everything older.
- **Big moments:** the 7-day Starter popup (the existing popup style, Premium offer) stays a modal, rare by rule.

**Tap actions**

| Kind | Opens |
|---|---|
| `week` | the "Your week" sheet on phone, the side panel on desktop. Contents: days, minutes, XP, the week's days, one "Getting better" line (from the most frequent corrected mistake of the week, or omitted if none) and "Practise now". |
| `pay` | the existing pay-now flow |
| `change_card` | the existing card update |
| `hint_packs` | the existing hint packs sheet |
| `premium` | the existing Premium sheet |
| `route` | an app route |

**API (learner, JWT)**
- `GET /v1/notifications/inbox` returns items that are not expired, not resolved, and from the last 30 days, plus `unread`.
- `POST /v1/notifications/inbox/:id/read`
- `POST /v1/notifications/inbox/read-all`
- `POST /v1/notifications/inbox/:id/dismiss` (refused for urgent items)
- Socket events: `notification.new` (item) and `notification.changed` (id, read/dismissed/resolved). Every open tab and device stays in step.

**Routing service**
`NotificationsService.notify(userId, type, ctx)` replaces direct push calls:
1. builds the message (`messages.ts`)
2. runs the Phase 2 policy
3. picks the channel:
   - online → in-app
   - else push if the catalogue allows it, permission exists and caps allow
   - else in-app only
4. sends email additionally where the catalogue lists email

Every send writes the existing `notification_log` row with `channel`.

**Presence**
In-process, via the events socket. Production runs one backend server (user, 2026-12-13), so in-process presence is correct. If a second server is ever added, presence must move to a shared store first; the presence check sits behind one function so that change stays small.

### Part B: the rest of the catalogue

Each row of the approved doc becomes a `type` in `messages.ts`, with Sinhala and English text, expiry, category, surface and tap action. The Phase 2 types stay as they are.

**Trigger sources**

| Source | Types |
|---|---|
| Sign-up | welcome email; first-call nudge at 2 h (push) and 24 h (email) |
| Call end (sessions service) | first call done, daily goal done, streak milestone (3/7/14/30/50/100), XP milestone; the minutes-ran-out upgrade card |
| Roadmap | level complete; after Level 1, the Level 2 preview nudge (Starter only) |
| Hints | hints low (≤ 5), out of hints in a call |
| PayHere webhook (payments service) | welcome to Premium, receipt, payment failed (resolved when the next payment succeeds), cancelled, back on Starter |
| Sessions, weekly pass | repeated mistake: the same corrected mistake in 3+ sessions, at most weekly (push) |
| Scheduler | Day 2 and Day 3 nudges; first week (day 7, 3+ active days); minutes are back (08:00); weekly report (Sunday 18:00: email + For-you item, replacing the Phase 2 weekly push for learners with an inbox); missed you (3 d, existing), a week away (7 d email, plus push if allowed), something new (14 d email); intro price ending (5 days before first full-price charge); Premium ending (2 days before) |
| Admin | "new conversations" announce (in-app; push to learners active in the last 14 days); maintenance (existing admin page) sets an urgent item with `resolved_at` = end of window |

**Upgrade nudges**
- The doc's moments:
  - minutes ran out during a call (in-app card)
  - used all minutes on 3 of the last 5 days (push)
  - out of hints in a call (in-app)
  - finished Level 1 (in-app, push if away)
  - viewed the intro offer without buying (push 3 days later)
  - 7-day streak on Starter (the popup)
- Starter only.
- Every waiting nudge is cancelled the moment a learner becomes Premium.
- Prices come from the plan catalogue at render time.

### Part C: email and receipts

**Sender**
- `EmailSender` interface: `send({to, subject, html, text, headers, attachments})`.
- `FakeEmailSender` is the default: it records messages and writes them to `.tmp/emails/` in development.
- `SmtpEmailSender` (nodemailer) turns on when `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`EMAIL_FROM` are set. This is the last step, once the user gives the details.

**Templates** (layouts from the canvas boards)

| Template | Type | Notes |
|---|---|---|
| Welcome and confirm | transactional | |
| Weekly report | progress, marketing | button "Keep it going" opens the app |
| A week away / something new | reminders, marketing | |
| Welcome to Premium, with receipt | billing | |
| Payment received | billing | for renewals, hint packs, extra talk time |
| Payment failed | billing | |
| Intro price ending | billing | |
| Cancelled | billing | |

Every template has HTML and plain-text parts, in the learner's language.

**Addresses**
- Migration 040 adds to `profiles`: `email_confirmed_at`, `email_confirm_token_hash`, `email_bounced_at`, plus a `email_unsubscribes` table (`user_id`, `category`, `created_at`).
- Confirming: a signed link to `GET /v1/email/confirm?token=…`.
- Unsubscribing: a per-category signed link to `GET/POST /v1/email/unsubscribe?token=…`, plus `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers on marketing email. The page confirms in the learner's language.
- Bounces: see Open items. The send path already refuses addresses with `email_bounced_at`.

**Receipts and invoices**
- Migration 041 adds `invoices`: `id`, `user_id`, `invoice_no`, `order_id` unique, `items` jsonb, `amount`, `currency`, `paid_at`, `card_last4`, `payhere_payment_id`, `created_at`.
  - Written once per successful PayHere payment, inside the webhook's success path.
  - Idempotent on `order_id`.
- `invoice_no` = the order id (`MAYA-SUB-…`, `MAYA-HINTS-…`, `MAYA-TOPUP-…`).
- The PDF is generated from the row when the email is sent (A4 layout from the canvas "PDF invoice" board), attached as `Invoice-<invoice_no>.pdf`, and not stored.
- A learner can re-download it: `GET /v1/billing/invoices/:invoiceNo.pdf` (owner only).
- Card update and pre-auth orders produce no invoice.

## Left to the builder

- Exact priorities inside For-you.
- Component file split.
- How the toast queue waits for the call screen.
- Template function names.
- The pdfkit drawing code.
- Test fixtures.

## Decided after review (2026-12-13)

1. **Backend servers:** one, so presence lives in process.
2. **Screens the doc names that don't exist:** decided by Claude, as the user asked.
   - The streak milestone push opens Home, where the toast and the bell show the milestone.
   - The repeated-mistake push stays. It opens a casual conversation with that mistake as its topic.
3. **Invoice:** English.
4. **Languages:** in-app is Sinhala only; push is the Sinhala-English mix (see Constraints).

## Open items (need the user)

1. **Bounces.** These depend on the SMTP provider: a webhook or a bounce mailbox. Decided when the SMTP details arrive. Until then, only hard SMTP rejects at send time mark an address bounced.
2. **Sinhala texts** for every in-app message and push; English drafts are used until then.
3. **Invoice header details:** company name, postal address, support email.
4. **Placeholders still on the boards:** Premium minutes and prices come from the plan catalogue.
5. **Email language:** confirm that emails keep following each learner's language.
