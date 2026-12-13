# Gate: Notifications Phase 2: automatic reminders, weekly summary, Premium offer, tab reuse

Plan: `docs/plans/2026-12-12-notifications-phase-2.md` (from `docs/plans/notifications-retention-plan.md`
§5 B1, B2, C1, D1, E1).
Branch: `feat/notifications-foundations`. Date: 2026-12-12.
**Status: APPROVED by the product owner on 2026-12-12.** Tested on the local Supabase stack (`maya-backend/supabase/README.md`),
never against production.

## Done
- **DB** `036_notification_dedupe.sql`: `notification_log.dedupe_key` and a unique index on
  `(user_id, type, dedupe_key)`. A scheduled push goes out once, even when two servers run the same
  job. Also `035_enable_rls_remaining.sql`: RLS on for `onboarding_events`, `promotion_campaigns`,
  `promotion_claims`, `user_complaints` (backend-only tables; no policies needed).
- **Send once** (`notifications.service.ts`): a second send with the same key returns `duplicate`
  and sends nothing. A skip claims the key too, so a skipped learner is not retried every 15 minutes.
  The log row is finished even if removing dead tokens fails.
- **Daily nudge** (`practice.ts`, `messages.ts`): a practice day is a Colombo calendar day with a
  call of at least 60 s. One nudge a day at most, at the learner's reminder time (6 PM if never set):
  - away exactly 3 days → "Maya misses you" (win-back)
  - 2+ days in a row ending yesterday → "Keep your N-day streak"
  - practised 1–2 days ago → "Time to practise with Maya" (uses their daily goal)
  - practised today, never practised, or away 4+ days → nothing (Phase 3)
- **Weekly summary**: Sunday 6 PM Colombo, minutes and days over the last 7 days (links to History),
  or a restart message when there was no practice.
- **Scheduler** (`notification-scheduler.ts`): every 15 minutes, **only when
  `NOTIFICATIONS_SCHEDULER=on`** (off by default). Everything goes through `sendToUser`, so Phase 1
  rules still apply (quiet hours, daily caps, holdout, back-off, kill switch, consent). One learner's
  error does not stop the others. Admin `POST /v1/admin/notifications/run-scheduler` runs it once;
  **dry run by default** (returns who would get what, sends and logs nothing); `{"dryRun": false}`
  really sends.
- **Premium offer after minutes run out** (E1): when a Starter call ends because the daily minutes
  are over, the Premium popup opens on the call-complete screen 1.5 s after it loads, once. Not during
  the call, so it never talks over Maya's wrap-up.
- **Background push clicks** (`firebase-messaging-sw.js`): our click handler now runs before the
  Firebase SDK's. Clicking a background notification focuses the open app tab and goes to the link
  (also on localhost), or opens a new tab if none is open.

## Verification
- Backend `npx vitest run --maxWorkers=2`: 428 passed, 4 skipped (57 new notification tests).
- Backend `tsc --noEmit`: none in notifications; the 15 errors are in older `live/` and `sessions/`
  spec files this phase did not touch.
- Frontend `tsc --noEmit` clean; `vitest run` 18 passed; lint error counts of the edited screens
  unchanged; `expo export -p web` OK and the new service worker is in the build.
- End to end on the local Supabase (fake push sender): dry run planned a "streak" nudge; the real run
  logged `skipped:quiet_hours` (it was 21:xx); a second run returned `duplicate`, refused by the real
  unique index. Test rows deleted afterwards.

- Fresh whole-branch review: no Critical. Fixed after review (each with a test that failed first):
  a failed send (e.g. FCM down) frees the day's key so the next run that hour retries; a
  "practised in the last 2 h" or kill-switch skip no longer uses up the day; push links with a
  backslash (`/\\host`, read by browsers as another site) are refused in the API, the app and the
  service worker, which also checks the origin again; session paging has a stable order; sends
  without a key work even before migration 036.
- Follow-ups also fixed: reminder hour limited to 8–20 in the API (a saved hour in quiet hours
  falls back to 6 PM); each real scheduler run marks 'sending' rows older than 10 minutes (left by a
  crash) as failed and retries them; the queued Premium offer expires after 10 minutes.

## Manual test script (on the local database)
1. `cd maya-backend && scripts/local-db.sh start`, then `npm run start:localdb`.
2. Sign in to the web app with `770000001`; allow notifications (a `notification_devices` row appears
   in Studio, http://127.0.0.1:54323).
3. In Studio, give that learner a session of 300 s yesterday (`sessions`), and set
   `notification_preferences.reminder_hour` to the current Colombo hour (between 8 and 20).
4. Dry run: `POST /v1/admin/notifications/run-scheduler` with header `x-admin-token` and body `{}` →
   `planned` lists the learner with `daily_reminder`.
5. Real run: body `{"dryRun": false}` → `sent: 1`, the notification shows. Run again → `duplicate: 1`.
6. Put the tab in the background, click the notification: the open tab comes to the front on
   `/dashboard`.
7. Premium offer: on a Starter account with almost no minutes left, finish a call that runs out →
   the Premium popup opens on the complete screen.

## Deploy order
1. Run `035_enable_rls_remaining.sql`, `036_notification_dedupe.sql`,
   `037_notification_device_app_version.sql` and `038_notification_defer_and_offer.sql` in the
   Supabase SQL editor, in that order (all safe to re-run).
2. Deploy the backend with `NOTIFICATIONS_SENDER=fcm` and the `FIREBASE_*` values. Set
   `NOTIFICATIONS_SCHEDULER=on` on **one** server only (the dedupe key makes a second one harmless,
   but one is enough). Keep it off on local backends.
3. In production, call `run-scheduler` with `{}` (dry run) first and check the list looks right.
4. Deploy web (new service worker; it takes over at once).

## Phone test (Pixel 8, Android dev build, local database)
- Push shows with the app open, in the background, and swiped away.
- Tap from the background opens the linked page and is recorded as opened.
- Tap from a swiped-away app opens the linked page and is recorded as opened. This first failed
  in the dev build: expo-dev-launcher (debug builds only) dropped the notification when it reloaded
  the dev server. Fixed with `patches/expo-dev-launcher+57.0.22.patch` (patch-package, applied on
  `npm install`). Release builds don't include the dev launcher; recheck once with a release APK
  after deploy.
- Device saved with platform android and app version 1.0.0 (migration 037).
- Notification icon: Maya's silhouette (white, accent #235EEA) instead of the plain circle,
  via `plugins/with-notification-icon.js`.
- Scheduler, real send: run once with the clock set to the learner's reminder hour the next day
  (12:05), real FCM. Picked the test account for a daily reminder (practised the day before),
  sent it to both devices, and the phone showed it. A second run the same day was a duplicate,
  not a second push. The test rows were then deleted so the real noon run can still send.
- If pushes stop arriving on the phone for every app, its Google push connection is stuck (seen
  once, 23:33–23:44); the backend still reports "sent". It recovers on its own or after a nudge.

## Web test (Safari, macOS, local database)
- Clicking a background push while on another tab brings the existing app tab to the front and
  moves it to the linked page (History); no new tab. Click recorded as opened.
- macOS "Summarize notifications" (Apple Intelligence) and Focus can delay or hold web banners;
  that is a Mac setting, not the app. The notification still lands in Notification Center.
- Settings (reminders on/off, reminder time) are kept after closing and reopening the app.
- Not tested: Chrome (not installed), iPhone (needs an iOS dev build).

## Known limits / not in Phase 2
- English only (Sinhala is Phase 3). No getting-started messages for learners who never practised,
  and no win-back after 4+ days (Phase 3).
- The streak-at-risk message goes out at the learner's reminder time, not a fixed 8 PM (one reminder
  a day; the learner chose that time).
- On Sunday at 6 PM a learner can get the daily nudge and the weekly summary together (different
  categories, each within its own daily cap).
- Phones still need a new development build to test pushes.
- Left on purpose: the scheduler handles learners one at a time (fine at today's numbers; add
  limited parallel sending when a single hour has thousands due). A background-push click only
  moves to the link when the app is signed in; signed out, the tab comes forward on sign-in.
- Later (agreed 2026-12-12): back-off for the after-call Premium offer. If a learner closes it 3
  days in a row, show it only every few days. Decide the interval from real dismiss and purchase
  numbers first.

## Phase 2 alignment (2026-12-13)

Brings Phase 2 in line with the approved behaviour doc ("How Maya's notifications behave"). Spec:
`docs/superpowers/specs/2026-12-13-notifications-phase-2-alignment-design.md`; plan:
`docs/superpowers/plans/2026-12-13-notifications-phase-2-alignment.md`.

What changed:
- Wording: all five messages in Sinhala (default) and English, in Maya's voice. Sinhala for `native_language` sinhala, missing or unknown; English for english and tamil.
- Numbers come from the learner's own sessions at send time: streak days, weekly days and minutes, and days away in the win-back (was a fixed "3 days").
- Timing: streak at risk at 20:00; the other daily nudges at the learner's own pick, else their usual practice hour (lower median of the last 10 sessions, kept within 8–20), else 18:00.
- Quiet hours hold: a message that would fall in 21:00–08:00 is saved as `deferred` and sent at 08:00, after checking the kill switch, opt-outs and caps again. If it would expire before 08:00 it is dropped (`skipped:expired`). Billing is never held.
- Expiry and replace: every push carries an expiry (reminder and streak: midnight; win-back: 2 days; weekly: 7 days; admin test: 1 hour) and a tag (`maya-<type>`), so a newer one replaces the older one on the phone. Facts in `docs/facts.md`, "Push expiry and replace".
- Caps: at most 2 non-billing pushes a day (on top of the existing rules); in-app rows never count toward push caps.
- Premium offer after a call: the app asks `POST /v1/notifications/in-app/premium-offer` first. Starter only; hidden for 14 days after 3 dismissals in a row; a tap on buy resets it. The app reports `dismissed` and `clicked`. Any failure means no offer.
- Migration `038_notification_defer_and_offer.sql` (adds `send_after`, `expires_at`, `payload`, `dismissed_at` and a partial index). Applied locally; **must run on production before this backend is deployed.**

Tests:
- Backend: `npx vitest run --maxWorkers=2`, 56 files, 487 passed, 4 skipped. `tsc` shows no errors in `src/notifications`.
- Frontend: `npx vitest run`, 29 passed; `npx tsc --noEmit` clean; `npx expo lint` on the changed files shows no new errors (27 older errors in `complete.tsx`, "Cannot access refs during render", are not from this change).

Phone check (local database, scratch scheduler with a fake clock):
- A 2-day streak was seeded for the test account. A dry run at 19:05 planned nothing; at 20:05 it planned `streak_risk`. The real send at 20:05 went to both devices (Firebase accepted 2 of 2).
- The Pixel was in deep sleep (Doze, screen off) at the time, so the push had not appeared after 2 minutes. A plain push with no expiry or tag was held the same way, so the delay comes from the phone, not from this change.
- Sent again with the phone awake: it appeared at once with title "ඔයාගේ දවස් 2 streak එක! 🔥", the full Sinhala body, tag `maya-streak_risk` and the blue icon colour. The user confirmed they saw it.
- The test rows (the log row and the seeded session) were deleted afterwards.

- Reminder time choice: "My usual time" is now the first option, selected by default, in the reminder popup and in Account › Notifications. It saves no fixed time, so reminders follow the learner's usual hour. Wording approved by the user.

Sinhala texts are the user's own; native check done by the user.

Follow-up for the user to decide: Firebase's docs disagree on the default Android priority for notification messages. Setting `android.priority: "high"` would wake a sleeping phone for reminders, at some battery cost. Not changed here.
