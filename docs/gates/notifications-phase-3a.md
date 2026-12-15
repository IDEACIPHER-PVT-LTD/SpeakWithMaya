# Gate: Notifications Phase 3, Part A (in-app channel)

**Status: APPROVED by the product owner on 2026-12-14.** Merged into `development` in PR #49. Nothing has been sent for real yet.

Branch `feat/notifications-foundations` (merged into `development`, PR #49). Plan: `docs/superpowers/plans/2026-12-13-notifications-phase-3a-in-app.md`. Spec: `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part A). Designs: https://claude.ai/artifact/5JQpvhzyAaMSYKEPGztj7s.

## What was built

| Task | Result |
|---|---|
| 1 | Migration `039_notification_inbox.sql` (table, 3 indexes, RLS on with no policies). `InboxStore` in two versions: memory and Supabase. |
| 2 | `inAppMessage`: Sinhala in-app text for daily reminder, streak at risk and missed you (the same text as the push). The weekly report card is in English: "Your week with Maya", "4 days · 23 minutes · +120 XP", button "View". A week with no practice gets a bell item only. |
| 3 | `EventsService.isOnline` (in-process presence, correct for one server) and the `notification.new` / `notification.changed` socket events. |
| 4 | `InboxService` (add, list, read, read all, dismiss, resolve, purge; every change is sent to the learner's open sockets). `NotificationsService.notify` always writes the inbox item and sends a push only when the learner is not in the app. Opening a push marks its inbox item read. |
| 5 | `GET /v1/notifications/inbox`, `POST …/inbox/:id/read`, `POST …/inbox/read-all`, `POST …/inbox/:id/dismiss` (400 for urgent, 404 when not found). The admin test now goes through `notify`: a toast in the app, a push when away. |
| 6 | The scheduler sends through `notify`. The Sunday 18:00 weekly report creates a For-you item with days, minutes, XP and the practised dates. The weekly XP comes from the shared `computeXpByUser` (no new column). Each run deletes inbox items older than 30 days. Learners without a push device but with practice in the last 14 days are now included. |
| 7 | App: inbox API, pure selectors (strip order, unread count, Today/Earlier, call routes, row times), inbox store with socket updates, `YourWeekStore`, `PracticeIntent`. |
| 8 | Bell with unread badge in both top bars; notifications sheet (phone) and panel under the bell (desktop); `runInboxAction`. |
| 9 | Phone/tablet Home strip; desktop urgent bar and For-you card beside the hero; Your week sheet (phone) and side panel (desktop), whose button is the hero's own ("Resume Practice" / "Start Talking"); glass toast (top on phone, bottom right on desktop, 4 s, never on a call screen). |

## Tests

- Backend: `npx vitest run` → 548 passed, 4 skipped (after the review fixes).
- Frontend: `npx vitest run` → 12 files, 58 passed; `npx tsc --noEmit` clean.
- Backend `npx tsc --noEmit`: no errors in the changed code. The errors it reports come from older spec files in `src/live/` and `src/sessions/` that this work didn't touch.
- Lint: no new errors. The two in `dashboard.tsx` (the variable used before its declaration) and `_layout.tsx` (setState in an effect) were already there.

## Manual checks

- Local backend (`npm run start:localdb`, restarted with this code): `GET /v1/notifications/inbox` without a token returns 401. The route exists and the Nest wiring boots.
- `SupabaseInboxStore` against the local Docker database:
  - the list leaves out expired, resolved and 31-day-old items
  - dismiss returns `urgent`, `ok` or `not_found` as it should
  - read changes only once
  - resolve and purge work
  - the test rows were removed afterwards
- **Still to do by hand (not done):** the in-browser look. It covers the bell badge, sheet and panel, "Mark all as read" in a second tab, the strip, the For-you card, Your week, and the toast on and off `/call`. Browser automation is not allowed here (rule 06). The plan's `run-at.mjs` does not exist. `.env.localdb` uses the real Firebase sender, so a real scheduler run would push to real devices, and it was not run.

## Final review fixes

A fresh review of the whole branch found two Important issues, now fixed with tests:
- **Duplicate messages:** a retried scheduler run no longer adds a second copy of the same message. Migration 039 adds `dedupe_key` with a unique index on `(user_id, dedupe_key)`.
- **Kill switch:** it now stops in-app messages too, not only pushes. Transactional messages still go out.

## Deploy order

1. Run `039_notification_inbox.sql` on production, after 035–038.
2. Deploy the backend.
3. Deploy the frontend.

## Rulings

- The weekly XP comes from the shared XP calculator (`computeXpByUser`, 7-day start). There is no new per-session XP column.
- The weekly card and the Your week view are in English, and so is the app chrome ("Notifications", "Mark all as read", "Today", "Earlier", "Messages stay here for 30 days."). Every other in-app message is in Sinhala.
- `pay` / `change_card` actions, urgent items (payment failed, maintenance) and the rest of the catalogue come in Part B.
- An inbox item is created even when push rules (preferences off, holdout, caps) skip the push ("else in-app only").
- The scheduler also reaches learners without a push device who practised in the last 14 days.
- Your week leaves out the "Getting better" line: Part A has no mistake data for it.
- The desktop For-you card has no ✕, as on the board. A message leaves Home once it is opened.
- The full list with costs is in the session's final message.
