# Gate: Notifications Phase 3, Part C2 (account email)

**Branch:** `feat/notifications-foundations` (merged into `development`, PR #49)
**Plan:** `docs/superpowers/plans/2026-12-13-notifications-phase-3c2-account-email.md`
**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part C)
**Status: APPROVED by the product owner on 2026-12-14.** Merged into `development` in PR #49. Nothing has been sent for real yet.

## What was built

| Item | What it does |
|---|---|
| Address state (migration 041) | `profiles.email_confirmed_at`, `profiles.email_bounced_at`, and table `email_unsubscribes` (one row per learner and category: `progress` or `reminders`). |
| Who confirms | **Sri Lankan learners (phone +94) don't confirm their email**: they signed in with an SMS code. Everyone else (Maya abroad, with a 7-day trial instead of Starter) confirms before getting marketing email. |
| Signed links | Confirm and unsubscribe links carry a signed token, so they work without signing in. Confirm links last 30 days and only work for the address they were sent to. Unsubscribe links never expire. |
| Welcome email, Sri Lanka | Sent when a learner adds or changes their email: at sign-up, in their profile, or by an admin. One per address. Same opening text, then "You're on the free Starter plan. Here's what you get" (5 minutes a day, 2 hints per call, Level 1 of the roadmap, voice captions), a **20% off Premium** box and a **Get Premium** button to `/upgrade`. The offer's prices come from the admin plan settings when the email is sent (now LKR 2,880 for 3 months, then 3,600). The box only shows if the learner can still get the intro offer. A Premium learner who changes their email gets a plain welcome. |
| Welcome email, abroad | The original version with **Confirm my email**. No plan list or offer. |
| Confirm page | `GET /v1/email/confirm?token=…` confirms the address, or says the link has expired or isn't valid. |
| Unsubscribe | Every marketing email has "Stop …" links in the footer and the one-click unsubscribe headers that Gmail and others show at the top. |
| Unsubscribe pages | In the email look (wordmark, white card, Maya picture, blue buttons), phone-friendly: **Ask** ("Stop weekly reports?", with an "Also stop reminder emails" box, Unsubscribe and Keep getting them). **Done** ("You're unsubscribed", Open Maya, **Subscribe again**). **Subscribed again**. **Link not valid**. Only a POST changes anything, so link scanners can't unsubscribe anyone. |
| Bounces and spam complaints | `POST /v1/email/resend-webhook`, checked with Resend's signature. A hard bounce stops all email to that address, billing included. A spam complaint stops weekly reports and reminders. |
| Weekly report email | Sunday 18:00, alongside the push and the in-app item. Only for a week with at least one day of practice. |
| A-week-away email | With the existing a-week-away push. Mentions the streak that ended on the last practice day (if it was 2+ days). |
| Something-new email | Email only: 14 days since the last practice, at the learner's reminder hour. **Draft text.** |
| Sending rules | Marketing email (weekly report, a week away, something new) goes only to **confirmed** addresses (Sri Lankan learners count as confirmed), never to unsubscribed or bounced ones, **at most 2 in 7 days**, and never between 21:00 and 08:00 Sri Lanka time (it waits until 08:00). Billing email and the welcome email go to any address that hasn't bounced. |
| Email pictures | `maya-frontend/public/email/waving.png` and `cheer.png` added. |

## Subjects (needs your OK)

| Email | Subject |
|---|---|
| Welcome, Sri Lanka, with offer | Welcome to Maya 👋 Here's 20% off Premium |
| Welcome, Sri Lanka, offer used | Welcome to Maya 👋 Here's what your Starter plan includes |
| Welcome, Premium learner | Welcome to Maya 👋 |
| Welcome, abroad | Welcome to Maya 👋 Please confirm your email |
| Weekly report | Your week with Maya: 4 days and 23 minutes of English |
| A week away | Tharindu, it's been a week. 5 minutes with Maya today? |
| Something new | New conversations are waiting for you on Maya |
| Welcome to Premium | You're on Premium 🎉 Your receipt is inside |
| Receipt | Your Maya receipt: LKR 1,990.00 (MAYA-SUB-48213) |
| Payment failed | Your Premium payment didn't go through |
| Intro price ending | Your Premium intro price ends on 13 Mar 2027 |
| Cancelled | Your Premium is cancelled. You have it until 12 Jan 2027 |

## Draft text: approved by the user on 2026-12-14

| Email or page | Text |
|---|---|
| A week away | "It's been 7 days since our last chat. Your {n}-day streak is waiting to start again, and five minutes is enough." Button: Start a 5-minute chat |
| Something new | "It's been two weeks since we last talked. There are new conversations to try, and Maya is ready when you are." Button: See what's new |
| 20% box | "LKR 2,880 a month for your first 3 months, then LKR 3,600. Unlimited talk time, every roadmap level and 50 hints a month." |
| Unsubscribe pages | "Stop weekly reports?" / "You're unsubscribed. You won't get weekly reports any more. Receipts and emails about your account still come." / "You're subscribed again" / "This link isn't valid" |

## New settings (backend `.env`; you set these, never in chat)

| Setting | Value |
|---|---|
| `RESEND_WEBHOOK_SECRET` | The signing secret (`whsec_…`) Resend shows when you add the webhook. Until it's set the webhook answers 503 and does nothing. |
| `EMAIL_LINK_SECRET` | Optional. Signs confirm and unsubscribe links. If unset, a secret derived from the Supabase key is used. Then rotating the Supabase key makes old links show "isn't valid", so set this to keep links stable. |
| `PUBLIC_API_URL` | Already used by sessions. Links in email point here. Default `https://api.speakwithmaya.com`. |

## Deploy order

1. Run `maya-backend/src/database/041_email_addresses.sql` on production, after 040.
2. Deploy the web app (new pictures), then the backend.
3. In Resend, add a webhook to `https://api.speakwithmaya.com/v1/email/resend-webhook` for `email.bounced` and `email.complained`. Put its secret in `RESEND_WEBHOOK_SECRET` and restart.
4. Existing Sri Lankan learners need no confirmation, so they start getting weekly reports and reminder emails right away. They get the welcome email only when they next change their email.

## Rulings made while building

- **"Sri Lankan" means a phone number starting +94.** That is how every learner signs in today. Someone abroad with no +94 number is asked to confirm.
- **The welcome offer is shown to everyone on Starter who can still get the intro price**, whatever their offers setting. You asked for it. Note that the app's own push and in-app upgrade nudges only go to learners who turned offers on.

- **Quiet hours are checked first**, then the confirmed, unsubscribed and 2-in-7-days checks, so the cap is counted at the moment of sending.
- **The weekly report email needs at least one day of practice.** An empty week gets no email (the push and the in-app item are unchanged).
- **Holdout groups apply to push only**, not email.
- **An admin changing a learner's email also sends the welcome email.** The plan named only sign-up and the profile screen.
- **Profile saves compare with the stored address.** The app sends the email on every save, so without this each save would undo the confirmation.
- **Switching back to an earlier address sends no second welcome** (one per address). That learner can confirm from the earlier email if it is under 30 days old.
- **Expired, forged and old-address confirm links get the same page**, with the same advice.
- **The raw webhook body is captured in `main.ts`** through the JSON parser's `verify` hook, only for the webhook path. Nest's `rawBody` option would not work here because `main.ts` parses JSON itself.
- **The sign-up path has no test of its own.** It shares the address-change code with the tested profile and admin paths.

## Checks

- Backend vitest: **784 passed, 4 skipped** (77 files).
- Second boot check after the welcome and page changes: the ask page served with its security headers; a POST with a bad link → 400 with the link-not-valid page.
- Visual check: the Sri Lanka welcome email and the ask and done pages, rendered with Quick Look.
- `tsc --noEmit`: no new errors.
- Boot check: built and started on port 3999 with `.env.localdb`, fake senders, `EMAIL_WORKER=off`, and test link and webhook secrets. All four `/v1/email` routes were mapped.
  - signed webhook → 200;
  - wrong signature → 401;
  - unsubscribe page with a valid token → 200 HTML with the button, `Referrer-Policy: no-referrer`;
  - junk confirm link → 400.
  - The process was stopped afterwards.
- Visual check: the welcome, weekly report and a-week-away emails, rendered with macOS Quick Look, match their boards.
- Real database (2026-12-13): migrations 040 and 041 applied to the local database, twice (re-running is safe). The real email store ran against it with a throwaway learner (removed afterwards). All checks passed: outbox queue, retry and duplicate keys; the marketing count; confirm, bounce and reset; matching an address in any case without wildcards; unsubscribe and resubscribe; welcome facts; invoice insert, duplicate refusal and read-back; the receipt-sweep and subscription queries.

## Added after the gate (2026-12-13)

- **Emails stay in English** (your decision).
- **Account › Invoices:** a list of every card payment (what was paid for, date, invoice number, amount) with a PDF button. The button opens a signed link that works for 1 hour, so it opens the same way on web and phones. API: `GET /v1/billing/invoices`; the PDF route also accepts that link.
- **Account › Notifications › Email:** "Weekly report" and "Reminder emails" switches. They use the same records as the unsubscribe links, so both stay in step. API: `GET/PUT /v1/notifications/email-preferences`.
- No design board: the layouts follow the existing Notifications sheet (your OK to skip a board).
- Checks: backend 792 passed; frontend 73 passed; tsc clean on both; no new lint errors. **Not looked at in a running app yet.**

## Not done yet

- **No real Resend send or webhook delivery:** that waits for your domain, key and webhook.
- **Not tested in real mail apps:** Gmail and Outlook not checked, including how they show one-click unsubscribe.
- **Sinhala versions** of the email text.
