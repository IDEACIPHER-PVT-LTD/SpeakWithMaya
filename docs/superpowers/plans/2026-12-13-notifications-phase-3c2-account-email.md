# Notifications Phase 3 Part C2: welcome/confirm, unsubscribe, weekly and win-back email — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Learners confirm their email from a welcome email. Confirmed learners get the weekly report, "a week away" and "something new" emails, with a one-click unsubscribe per category and at most 2 marketing emails a week. Hard bounces and spam complaints stop email.

**Architecture:** This builds on Part C1's outbox (`EmailService`, `email_outbox`).
- **Migration 041** adds `profiles.email_confirmed_at` and `profiles.email_bounced_at`, plus an `email_unsubscribes` table.
- **Links:** confirm and unsubscribe links carry stateless HMAC-signed tokens. The worker decides at send time whether a row may go out:
  - billing: anyone not bounced;
  - welcome: anyone not bounced;
  - marketing: confirmed, not bounced, not unsubscribed, under the weekly cap, outside quiet hours.
- **New public routes** in `EmailController`:
  - confirm;
  - unsubscribe (GET shows a page with a button, POST does it, which also serves RFC 8058 one-click);
  - the Resend webhook (Svix-signed).

**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part C: Addresses; Constraints: marketing email). Boards: EmailWelcome, EmailWeekly, EmailWinback.

## Global Constraints

- **Marketing email:** at most 2 sent in any 7 days, only to confirmed addresses. Quiet hours 21:00–08:00 Colombo: hold until 08:00.
- **Billing and welcome email** go to every address that has not bounced.
- **Language:** English drafts, from the boards, until Sinhala text arrives (spec Constraints). Pages are English too.
- **Link secret:** `EMAIL_LINK_SECRET`, else a key derived from `SUPABASE_SECRET_KEY`. Never logged.
- **Unsubscribe links work without sign-in and never expire.** Confirm links expire after 30 days.
- **Webhook:** `RESEND_WEBHOOK_SECRET` (whsec_…). The signature is checked on the raw body; timestamp tolerance 5 minutes.
- **Logs:** carry the address hash only.

## Review Focus

1. **A link scanner opening the unsubscribe URL** (a GET) → must not unsubscribe. Only a POST does.
2. **A tampered or foreign token** → 400 page, no change.
3. **A confirm token for an old address** (the email was changed since) → not confirmed.
4. **A third marketing email within 7 days** → skipped, not queued forever.
5. **A webhook with a bad signature or an old timestamp** → 401, no change.

---

### Task 1: Migration 041 and store methods

Files: `src/database/041_email_addresses.sql`, `email-store.ts` (+ memory, supabase, specs)
- **Recipient** gains `confirmedAt: Date|null` and `bouncedAt: Date|null`.
- **New store methods:**
  - `isUnsubscribed(userId, category): Promise<boolean>`
  - `unsubscribe(userId, category)` (idempotent)
  - `marketingSentSince(userId, since): Promise<number>` (rows with status `sent` and a marketing kind)
  - `confirmEmail(userId, emailHash): Promise<boolean>` (sets `email_confirmed_at` only when the current email hashes to emailHash)
  - `markBounced(email): Promise<number>` (profiles with that email, case-insensitive)
  - `resetAddressState(userId)` (clears confirmed and bounced)
- Tests for each, RED first.

### Task 2: Signed link tokens

File: `src/email/link-token.ts` + spec
- `signToken(secret, payload)` and `verifyToken(secret, token, now)`. The payload is `{u, p:'confirm'|'unsub', c?: category, h?: emailHash, exp?: epoch s}`.
- Format: base64url(JSON) + '.' + base64url(HMAC-SHA256).
- Tests:
  - a round trip works;
  - a tampered payload and a wrong secret are rejected;
  - an expired token is rejected;
  - a malformed token returns null.

### Task 3: Templates

`templates.ts`: new kinds `welcome`, `weekly_report`, `week_away`, `something_new`. `SiteInfo` gains `links?: {confirm?, unsubscribe?, manage}`.
- **welcome** (board EmailWelcome):
  - "Welcome to Maya, {name}! 👋", the two paragraphs, a "Confirm my email" button, and "Ready to talk? Start your first chat" linking to `/dashboard`;
  - footer: the sign-up line.
- **weekly_report** (board EmailWeekly):
  - "Your week with Maya", "You practised on {n} days this week, {name}. That's how habits are built.";
  - three tiles (the XP tile is hidden when XP is 0) and a "Keep it going" button linking to `/dashboard`;
  - footer: "You get this every Sunday. Stop weekly reports · Manage emails".
  - The "Getting better" box is left out: there is no per-week mistake data. Ruling.
- **week_away** (board EmailWinback):
  - "Maya misses you, {name}", "It's been 7 days since our last chat." plus, when the last streak was 2 or more, " Your {n}-day streak is waiting to start again, and five minutes is enough." Otherwise " Five minutes is enough.";
  - a "Start a 5-minute chat" button; footer: "You get this when you have been away for a while. Stop these reminders · Manage emails".
  - The "Pick up where you left off" line is left out: sessions carry no conversation title. Ruling.
- **something_new:** no board, so the text is a DRAFT: "New conversations are waiting", "It's been two weeks since we last talked. There are new conversations to try, and Maya is ready when you are.", button "See what's new" linking to `/roadmap`, footer same as week_away.
- Pictures: welcome `waving.png`, weekly `thumb.png`, away `cheer.png`.
- **Tests:** the board strings; the confirm and unsubscribe links appear; no unsubscribe footer on the welcome email; the XP tile is hidden at 0.

### Task 4: Worker gating and unsubscribe headers

`email.service.ts`:
- `MARKETING: {weekly_report:'progress', week_away:'reminders', something_new:'reminders'}`.
- **Before sending:**
  - bounced → skipped `bounced` (every kind);
  - marketing and not confirmed → skipped `not confirmed`;
  - unsubscribed → skipped `unsubscribed`;
  - `marketingSentSince(now−7d) >= 2` → skipped `marketing cap`;
  - Colombo hour ≥ 21 or < 8 → retry at the next 08:00 Colombo (attempts not counted).
- **Links:** marketing rows get `List-Unsubscribe: <{api}/v1/email/unsubscribe?token=…>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, plus the footer links. Welcome rows get the confirm link (30-day token).
- `EmailSettings` gains `apiOrigin` (`PUBLIC_API_URL`, default `https://api.speakwithmaya.com`) and `linkSecret`.
- `addressChanged(userId, email)`: resets the address state and enqueues `welcome` with key `welcome/<userId>/<hash>`.
- **Tests:** one per gate, plus the headers and the quiet-hours deferral.

### Task 5: EmailController (confirm, unsubscribe, webhook)

`src/email/email.controller.ts` + spec, registered in EmailModule.
- `GET /v1/email/confirm?token`: valid → `confirmEmail` → page "Your email is confirmed" (or "This link has expired"/"isn't valid").
- `GET /v1/email/unsubscribe?token` → a page with a form button "Unsubscribe" (POST to the same URL).
- `POST /v1/email/unsubscribe?token` → unsubscribe → page "You're unsubscribed from {weekly reports|reminders}". The same handler serves one-click.
- `POST /v1/email/resend-webhook`: verify Svix over the raw body (`req.rawBody`; enable `rawBody: true` in main.ts).
  - `email.bounced` with type Permanent or subType Suppressed → `markBounced` for each `data.to`.
  - `email.complained` → unsubscribe from both marketing categories for profiles with that email.
  - Otherwise 200 with nothing done. Bad signature → 401.
- **Tests:** each branch, with a signature computed in the test.

### Task 6: Triggers

- **Weekly report:** in the scheduler weekly branch (`progress` pref on) → enqueue `weekly_report` `{days, minutes, xp}`, key `weekly_report/<user>:<today>`.
- **week_away row** → enqueue `week_away` `{streak}`, key `week_away/<user>:<date>`. The streak is the run ending on the last practice day.
- **New row `something_new`:** 14 days since the last practice, reminders on, at the reminder hour. Email only, no push or in-app; key `something_new/<user>:<date>`.
- **Address changes:** AuthService (registration email and profile update) → `email.addressChanged` when the email changes.
- Tests per trigger.

### Task 7: Pictures, gate doc, checks

- `maya-frontend/public/email/{waving,cheer}.png` via sips.
- `docs/gates/notifications-phase-3c2.md`.
- Full backend suite and tsc. Boot check.
