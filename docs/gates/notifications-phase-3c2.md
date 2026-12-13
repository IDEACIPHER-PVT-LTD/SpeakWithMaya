# Gate: Notifications Phase 3, Part C2 (account email)

**Branch:** `feat/notifications-foundations` (local, not pushed)
**Plan:** `docs/superpowers/plans/2026-12-13-notifications-phase-3c2-account-email.md`
**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part C)
**Status:** built and tested with the fake sender. No real email has been sent yet.

## What was built

| Item | What it does |
|---|---|
| Address state (migration 041) | `profiles.email_confirmed_at`, `profiles.email_bounced_at`, and table `email_unsubscribes` (one row per learner and category: `progress` or `reminders`). |
| Signed links | Confirm and unsubscribe links carry a signed token, so they work without signing in. Confirm links last 30 days and only work for the address they were sent to. Unsubscribe links never expire. |
| Welcome email | Sent when a learner adds or changes their email: at sign-up, in their profile, or by an admin. Has the "Confirm my email" button. One per address. |
| Confirm page | `GET /v1/email/confirm?token=…` confirms the address, or says the link has expired or isn't valid. |
| Unsubscribe | Every marketing email has "Stop …" links in the footer and the one-click unsubscribe headers that Gmail and others show at the top. `GET /v1/email/unsubscribe` shows a page with an Unsubscribe button. Only a POST unsubscribes, so link scanners can't do it by accident. |
| Bounces and spam complaints | `POST /v1/email/resend-webhook`, checked with Resend's signature. A hard bounce stops all email to that address, billing included. A spam complaint stops weekly reports and reminders. |
| Weekly report email | Sunday 18:00, alongside the push and the in-app item. Only for a week with at least one day of practice. |
| A-week-away email | With the existing a-week-away push. Mentions the streak that ended on the last practice day (if it was 2+ days). |
| Something-new email | Email only: 14 days since the last practice, at the learner's reminder hour. **Draft text.** |
| Sending rules | Marketing email (weekly report, a week away, something new) goes only to **confirmed** addresses, never to unsubscribed or bounced ones, **at most 2 in 7 days**, and never between 21:00 and 08:00 Sri Lanka time (it waits until 08:00). Billing email and the welcome email go to any address that hasn't bounced. |
| Email pictures | `maya-frontend/public/email/waving.png` and `cheer.png` added. |

## Draft text (needs your OK)

| Email | Subject | Body |
|---|---|---|
| Welcome | Welcome to Maya 👋 | "Welcome to Maya, {name}! 👋 I'm Maya, your English speaking partner… First, please confirm this is your email. Then I can send you your weekly progress." Button: Confirm my email |
| Weekly report | Your week with Maya: {n} days of practice | Days / minutes / XP tiles. Button: Keep it going |
| A week away | Maya misses you | "It's been 7 days since our last chat. Your {n}-day streak is waiting to start again, and five minutes is enough." Button: Start a 5-minute chat |
| Something new | New conversations are waiting | "It's been two weeks since we last talked. There are new conversations to try, and Maya is ready when you are." Button: See what's new |
| Confirm page | – | "Your email is confirmed" / "This link has expired or isn't valid" |
| Unsubscribe page | – | "Stop weekly reports by email?" → "You're unsubscribed from weekly reports". "You'll still get receipts and other emails about your account." |

The email bodies follow the boards. The subjects, the something-new email and the two pages have no board.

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
4. Existing learners' addresses are not confirmed yet, so they get no marketing email until they confirm. They get a welcome email only when they next change their email. Say if you want a one-time "please confirm" email to everyone who already has an address.

## Rulings made while building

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

- Backend vitest: **770 passed, 4 skipped** (77 files).
- `tsc --noEmit`: no new errors.
- Boot check: built and started on port 3999 with `.env.localdb`, fake senders, `EMAIL_WORKER=off`, and test link and webhook secrets. All four `/v1/email` routes were mapped.
  - signed webhook → 200;
  - wrong signature → 401;
  - unsubscribe page with a valid token → 200 HTML with the button, `Referrer-Policy: no-referrer`;
  - junk confirm link → 400.
  - The process was stopped afterwards.
- Visual check: the welcome, weekly report and a-week-away emails, rendered with macOS Quick Look, match their boards.

## Not done yet

- **Real database:** Docker wasn't running, so migration 041 and the store queries haven't run against a real database. Confirm and unsubscribe (which write to it) were tested only with the fake database.
- **No real Resend send or webhook delivery:** that waits for your domain, key and webhook.
- **Not tested in real mail apps:** Gmail and Outlook not checked, including how they show one-click unsubscribe.
- **No email settings screen in the app:** "Manage emails" links to Account. Turning email categories on and off in the app is still to come.
- **Sinhala versions** of the email text.
