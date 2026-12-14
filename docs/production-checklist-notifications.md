# Production checklist: notifications, email and admin

What is still needed before the notifications work (merged into `development` in PR #49) goes live. The details of each part are in `docs/gates/notifications-*.md`.

Status on 2026-12-14: everything is built and tested locally with the fake push and email senders. Nothing has been sent for real yet.

## 1. Sign-offs

- [x] Phase 3 parts A, B, C1 and C2: approved on 2026-12-14.
- [ ] Approve the admin pages (`docs/gates/notifications-admin.md`).
- [ ] Approve the draft wording for "Also send by email":
  - the switch hints in admin
  - the email footer
  - the "News and offers" setting in the app
  - the unsubscribe pages

  See `docs/gates/notifications-admin.md`.
- [ ] Approve the talk-time card captions "talk time" and "hints left" (Home on phones and the desktop sidebar).
- [ ] Confirm the prices in the welcome email's 20% box match the plan: LKR 2,880 a month for 3 months, then LKR 3,600.

Already approved on 2026-12-14: the 12 English automatic messages, the email texts, and the Sinhala in-app texts (two reworded).

## 2. Database (Supabase, production)

Run these in the SQL editor, in order, **before** deploying the backend. Each one is safe to re-run.

- [ ] 035_enable_rls_remaining
- [ ] 036_notification_dedupe
- [ ] 037_notification_device_app_version
- [ ] 038_notification_defer_and_offer
- [ ] 039_notification_inbox
- [ ] 040_email_outbox_and_invoices
- [ ] 041_email_addresses
- [ ] 042_notification_admin
- [ ] 043_notification_language
- [ ] 044_notification_recurring
- [ ] 045_notification_engagement
- [ ] 046_admin_message_email

## 3. Accounts and services

**Resend**
- [ ] Move the Resend account to the Pro plan.
- [ ] Verify the domain **speakwithmaya.com** itself in Resend, not a subdomain. The DNS records come from Resend.
- [ ] Add a webhook to `https://<api>/v1/email/resend-webhook` for bounces and spam complaints, and copy its signing secret.

**Mailboxes**
- [ ] Create mailboxes or forwards for **billing@**, **notification@**, **newsletter@** and **marketing@**. Learners may reply to them.
- [ ] noreply@ needs no inbox.
- [ ] verification@ is for later: set it as the sender in Supabase Auth if Supabase ever sends email.

**Firebase**
- [ ] Create a service account for the backend.
- [ ] Get the web app config and the VAPID key for the frontend.

## 4. Backend settings (server env, never in git or chat)

| Setting | Value |
|---|---|
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Admin login. There is no built-in password. |
| `NOTIFICATIONS_SENDER` | `fcm` |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase service account |
| `NOTIFICATIONS_SCHEDULER` | `on` on **one** server only |
| `NOTIFICATIONS_WEB_ORIGIN` | The web app address used in links, e.g. `https://app.speakwithmaya.com` |
| `PUBLIC_API_URL` | The API address that email links point to |
| `EMAIL_SENDER` | `resend` |
| `RESEND_API_KEY` | From Resend |
| `RESEND_WEBHOOK_SECRET` | The webhook's `whsec_…` secret |
| `EMAIL_LINK_SECRET` | Optional but recommended: keeps unsubscribe links working if the Supabase key changes |
| `INVOICE_COMPANY_NAME`, `INVOICE_POSTAL_ADDRESS`, `SUPPORT_EMAIL` | Invoice header. Receipts wait until all three are set. |
| `RECEIPTS_SINCE` | ISO time from which payments get receipts, e.g. the deploy time. Unset means no receipts are sent. |
| `EMAIL_FROM_NAME`, `EMAIL_FROM_DOMAIN`, `EMAIL_FROM_*` | Optional. Defaults: `Maya`, `speakwithmaya.com`. |

`EMAIL_FROM` is no longer used.

**Important:** switch on Resend in the same deploy that runs migration 040, or set `EMAIL_WORKER=off` until you do. The fake sender marks emails as sent, and those are never re-sent.

## 5. Frontend settings (build env)

- [ ] `EXPO_PUBLIC_FIREBASE_API_KEY`
- [ ] `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN`
- [ ] `EXPO_PUBLIC_FIREBASE_PROJECT_ID`
- [ ] `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET`
- [ ] `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
- [ ] `EXPO_PUBLIC_FIREBASE_APP_ID`
- [ ] `EXPO_PUBLIC_FIREBASE_VAPID_KEY`

Phones also need a new EAS build: push uses native code.

## 6. Deploy order

1. Run the migrations (section 2).
2. Set the backend settings (section 4).
3. Deploy the backend.
4. Call the scheduler's dry run (`run-scheduler` with `{}`) and check the list of messages looks right.
5. Deploy the web app. It has a new service worker, which takes over at once.
6. Build and release the phone apps.

## 7. Checks to do for real (nobody has done these yet)

- [ ] A real push on an Android phone, an iPhone and web: delivered, tapped, and the tap counted as opened.
- [ ] Real emails: welcome, receipt with the PDF invoice, payment failed, weekly report, and an admin message with "Also send by email".
  - Check them in Gmail and Outlook, including one-click unsubscribe.
- [ ] A bounce and a spam complaint arrive through the Resend webhook.
  - **Checked locally on 2026-12-14:** a second backend with a test secret was sent events signed the way Resend signs them. All behaved correctly:
    - wrong signature: refused (401)
    - an event older than 5 minutes: refused (401)
    - soft bounce: ignored
    - hard bounce, with the address in different capitals: email stopped for that learner
    - spam complaint: learner unsubscribed from weekly reports, reminders, and news and offers
    - "delivered" event: ignored
  - **Still to do for real:** once the webhook is set up, send to `bounced@resend.dev` and `complained@resend.dev` from the Resend dashboard or the API. Then check that the webhook calls arrive and the learner is marked.
- [ ] Admin pages with real data: Notifications (all tabs, Send message, scheduled messages), Maintenance & SMS, and the Analytics › Notifications tab.
- [ ] The 10% holdout and the engagement numbers look sensible after a week of real sends.

## 8. Left out on purpose

These are agreed decisions, not unfinished work:
- receipts for telco (Ideamart/mSpace) and App Store payments
- VAT on invoices
- AI-written messages
- comeback rewards
- Sinhala emails (all email stays in English)
