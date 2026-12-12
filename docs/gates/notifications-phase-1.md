# Gate: Notifications Phase 1: push foundations, reminder popup, settings

Plan: `docs/plans/2026-12-12-notifications-phase-1.md` (from `docs/plans/notifications-retention-plan.md`).
Branch: `feat/notifications-foundations`. Date: 2026-12-12.
**Status: APPROVED by the product owner on 2026-12-12.** Web push tested end to end locally
(allow → device saved → FCM → notification → click opens the dashboard). Phones not tested yet
(need a new development build).

Design canvas (approved screens to compare against): https://claude.ai/artifact/EkdwYUjuEBn9NsVBxH8VCg

## Done
- **DB** `maya-backend/src/database/034_notifications.sql` (renumbered from 033, which complaint replies
  use): `notification_devices`, `notification_preferences` (offers off by default, consent time and
  source), `notification_log` (every send and skip, opened/clicked/converted), `notification_settings`
  (kill switch). RLS on, service role only, rows deleted with the profile. **Applied to Supabase on
  2026-12-12** (checked read-only: all 4 tables answer).
- **Send policy** `notifications/notification-policy.ts` (pure, 29 tests): quiet hours 21:00–08:00
  Colombo, 1 reminder and 1 progress push a day, no offer on a reminder day, offers ≤1 per 3 days and
  ≤2 per 7, ≤5 non-transactional a week, back-off after 5 and 10 unopened, skip reminders within 2 h
  of practice, 10% holdout, kill switch. Transactional always sends; offers need consent.
- **Senders**: real Firebase (`NOTIFICATIONS_SENDER=fcm` + `FIREBASE_*`) or a fake that only logs
  (the default). Dead tokens are deleted. Web links carry `?push=<logId>` so web opens are counted.
- **Endpoints**: `POST/DELETE /v1/notifications/devices`, `GET/PUT /v1/notifications/preferences`,
  `POST /v1/notifications/events`; admin `POST /v1/admin/notifications/test`,
  `PUT /v1/admin/notifications/kill-switch` (AdminGuard).
- **App (web, Android, iOS)**: push registration (`push.web.ts` with a service worker,
  `push.native.ts` with React Native Firebase), token kept registered while signed in, removed on
  sign-out, taps open the in-app link and are counted. Web manifest for iPhone Add to Home Screen.
- **Screens** (designed to match the plan popups and Account cards):
  - Reminder popup: asks before the system prompt; after the 1st and 3rd finished calls and after a
    daily-goal change; Not now waits 7 days; at most 3 asks. States: ask, reminders on, blocked.
  - Account › Notifications: device status, practice reminders + time, progress, offers (consent).
  - iPhone guide: Add to Home Screen steps (web push on iPhone needs it).

## Verification
- Backend `npx vitest run --maxWorkers=2`: 368 passed, 4 skipped (after merging `origin/development`).
- Backend `tsc --noEmit`: only the 12 pre-existing spec-file errors; none in notifications.
- Frontend `tsc --noEmit` clean; `vitest run` 7 passed; `expo lint` 0 errors in new files (edited
  screens' error counts unchanged); `expo export -p web` OK, service worker and manifest in the build.
- Firebase service-account key authenticates (OAuth token for the messaging scope).

## Manual test script (NOT RUN yet)
1. Web (Chrome, signed in): Account › Notifications → Turn on notifications → allow. A row appears in
   `notification_devices`.
2. Send yourself a test: `POST /v1/admin/notifications/test` `{userId, title, body, link:"/dashboard"}`
   with `NOTIFICATIONS_SENDER=fcm` on the backend. Background the tab: the notification shows; click it:
   the app opens `/dashboard` and the log row gets `opened_at`.
3. Toggle each switch and change the time; reload; values persist. Offers on → `offers_consent_at` set.
4. Finish a first call, return to the dashboard: the reminder popup shows once. Not now → no popup
   for 7 days.
5. iPhone Safari (not added to Home Screen): Yes, remind me → iPhone guide. After adding to the Home
   Screen and opening from there: Turn on notifications works (iOS 16.4+).
6. Android dev build: Yes → Android 13 permission prompt → allowed → device row with platform android.
7. Sign out: the device row is removed.
8. Kill switch on: a reminder is logged `skipped:kill_switch`; the admin test still sends.

## Deploy order
1. Migration 034 (done).
2. Deploy backend; set `NOTIFICATIONS_SENDER=fcm`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`,
   `FIREBASE_PRIVATE_KEY` on the server (not in git) once the manual test passes; until then pushes
   are only logged.
3. Deploy web. Native: new dev/EAS build (React Native Firebase is native code).

## Known limits / not in Phase 1
- Nothing sends reminders or progress pushes on a schedule yet: that is Phase 2 (the jobs that call
  `sendToUser`). Phase 1 is the pipe, the rules, the consent and the screens.
- The "3-day streak" ask trigger is replaced by "3rd finished call" (no day-streak data in the app).
- Firebase marks registration tokens deprecated in favour of FIDs; tokens still work and are the
  default. Moving to FIDs is later (`docs/facts.md`).
- No `setBackgroundMessageHandler` (all pushes have a visible notification payload).
