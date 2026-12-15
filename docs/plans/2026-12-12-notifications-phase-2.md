# Notifications Phase 2 ("core five") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send the first automatic notifications (daily reminder, streak at risk, 3-day win-back, weekly summary) safely from a scheduler, show the Premium offer right after a learner runs out of daily minutes, and make background web-push clicks reuse the open app tab.

**Architecture:** A 15-minute scheduler in the existing `notifications` module picks the learners who are due (reminder hour or Sunday 6 PM, Asia/Colombo), chooses one message per learner from pure functions (practice days → streak → which nudge), and sends through the existing `NotificationsService.sendToUser`, so every Phase 1 rule (quiet hours, caps, holdout, back-off, kill switch, consent) still applies. A `dedupe_key` with a unique index makes each send happen once even when two servers (or a local backend on the production database) run the same job.

**Tech Stack:** NestJS 11 + `@nestjs/schedule` (already in `app.module.ts`), Supabase (service role), Vitest 4; Expo Router app; Firebase compat service worker.

**Spec:** `docs/plans/notifications-retention-plan.md` (§5 B1, B2, C1, D1, E1; §6 Level 1; §7 rules; §9 Phase 2). Phase 1 gate: `docs/gates/notifications-phase-1.md`.

## Global Constraints

- Quiet hours 21:00–08:00 Asia/Colombo; all scheduled sends go through `sendToUser` (policy unchanged).
- At most 1 reminder push per learner per Colombo day: B1, B2 and D1 are **one** daily nudge with three wordings, never three pushes.
- English only in Phase 2 (Sinhala is Phase 3). Copy says "Maya", never Google/Gemini. No conversation content or mistakes on the lock screen.
- Scheduler runs only when `NOTIFICATIONS_SCHEDULER=on` (default off). The local `.env` points at production and must stay off.
- No SQL or scripts against the database from the agent; migrations are applied by the user in the Supabase SQL editor.
- Links are in-app paths (`/dashboard`, `/history`); the push carries `link` and `logId` in `data`.
- Reminder time when the learner never chose one: **18:00** (the app already shows 6 PM).
- Deviation from spec §5: B2 (streak at risk) goes out at the learner's reminder time, not a fixed 8 PM, because the daily cap allows one reminder a day and the learner chose that time.
- E1 (spec: "during the call") shows right after the call ends, on the complete screen: the call already says "Your minutes are over", and a popup mid-wrap-up would talk over Maya.

## Review Focus

1. Two servers run the job in the same minute → each learner gets one push (unique `dedupe_key`).
2. A learner practised today (Colombo) at 00:30 → no nudge; practised 23:50 yesterday → counts for yesterday, not today (Colombo day boundaries, not UTC).
3. A learner with no device, reminders off, or in the holdout → a single logged skip, no retries every 15 minutes.
4. Scheduler errors for one learner (DB error, FCM down) → the others in the batch are still processed.
5. Server down at 18:00, back at 18:10 → the 18:15 run still sends the 18:00 reminders (due = hour matches, any quarter).

---

### Task 1: Send once per key (dedupe)

**Files:**
- Create: `maya-backend/src/database/036_notification_dedupe.sql`
- Modify: `maya-backend/src/notifications/notification-store.ts`, `notification-store.memory.ts`, `notification-store.supabase.ts`, `notifications.service.ts`
- Test: `notifications.service.spec.ts`, `notification-store.supabase.spec.ts`

**Interfaces:**
- Produces: `NewLogRow.dedupeKey?: string | null`; `insertLog(row): Promise<string | null>` (null = that `(user_id, type, dedupe_key)` already exists); `OutgoingNotification.dedupeKey?: string`; `sendToUser` returns `{ logId: null, status: 'duplicate' }` and sends nothing on conflict.

- [ ] **Step 1: Migration 036**: `ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS dedupe_key TEXT NULL;` and `CREATE UNIQUE INDEX IF NOT EXISTS notification_log_dedupe_idx ON notification_log (user_id, type, dedupe_key) WHERE dedupe_key IS NOT NULL;` Header comment like 034 (safe to re-run, run before deploying).
- [ ] **Step 2: Failing tests**
  - service: `sends once when the same dedupe key is used twice` → second call `{ status: 'duplicate' }`, sender called once.
  - service: `a skip also claims the key` → first call skipped (quiet hours), second call with same key → `duplicate`, one log row.
  - supabase store: `insertLog returns null on a unique-key conflict` (fake db resolves `{ data: null, error: { code: '23505', message: 'dup' } }`) and `throws on other errors`.
- [ ] **Step 3: Run** `npx vitest run src/notifications` → Expected: the new tests FAIL.
- [ ] **Step 4: Implement**: memory store keeps a `Set` of `user|type|key`; Supabase store sends `dedupe_key` and maps error code `23505` to `null`; service passes `dedupeKey` on the first insert (skip row or `sending` row) and returns `duplicate` when it gets `null`. Wrap send + `finishLog` in try/finally so a thrown `deleteTokens` still finishes the row (Phase 1 deferred minor).
- [ ] **Step 5: Run** `npx vitest run src/notifications` → Expected: PASS.
- [ ] **Step 6: Commit** `feat(notifications): send once per dedupe key`.

### Task 2: Practice days, streak and the daily nudge (pure)

**Files:**
- Create: `maya-backend/src/notifications/practice.ts`, test `practice.spec.ts`

**Interfaces:**
- Produces:
  - `colomboDate(d: Date): string` (`YYYY-MM-DD` in Asia/Colombo)
  - `PracticeSession { startTime: Date; durationSeconds: number }`; a practice day = a Colombo date with a session of **≥ 60 s** (any status).
  - `practiceDays(sessions: PracticeSession[]): Set<string>`
  - `streakEndingYesterday(days: Set<string>, today: string): number`
  - `daysSinceLastPractice(days: Set<string>, today: string): number | null` (null = never)
  - `chooseDailyNudge(days: Set<string>, today: string): 'winback_3d' | 'streak_risk' | 'daily_reminder' | null`
- Rules for `chooseDailyNudge`: never practised → null (getting-started messages are Phase 3); practised today → null; exactly 3 days since → `winback_3d`; 4–7 days → null (D2+ are Phase 3); streak ending yesterday ≥ 2 → `streak_risk`; otherwise (1–2 days since) → `daily_reminder`; 8+ days → null.

- [ ] **Step 1: Failing tests** (`now` = 2026-12-12 Colombo):
  - `a 23:50 Colombo session on the 11th counts for the 11th, a 00:10 session on the 12th for the 12th` (UTC times `2026-12-11T18:20Z`, `2026-12-11T18:40Z`).
  - `sessions under 60 s are not practice`.
  - `streak: practised 9, 10, 11 → 3; practised 10, 11 and today → 2 (today not counted); gap on the 10th → 1`.
  - `chooseDailyNudge`: practised today → null; never → null; last practice the 9th → `winback_3d`; last the 6th → null; 10th + 11th → `streak_risk`; only the 11th → `daily_reminder`; only the 10th → `daily_reminder`.
- [ ] **Step 2: Run** `npx vitest run src/notifications/practice.spec.ts` → Expected: FAIL (module missing).
- [ ] **Step 3: Implement** with `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' })`; date arithmetic on `YYYY-MM-DD` strings via UTC midnight.
- [ ] **Step 4: Run** → Expected: PASS.
- [ ] **Step 5: Commit** `feat(notifications): practice days, streak and daily nudge choice`.

### Task 3: Message copy (pure)

**Files:**
- Create: `maya-backend/src/notifications/messages.ts`, test `messages.spec.ts`

**Interfaces:**
- Produces: `NudgeType = 'daily_reminder' | 'streak_risk' | 'winback_3d'`; `nudgeMessage(type, { dailyGoal: number; streak: number }): PushMessage`; `weeklySummaryMessage({ minutes: number; days: number }): PushMessage`; `NUDGE_COOLDOWN_HOURS = 20`, `WEEKLY_COOLDOWN_HOURS = 6 * 24`.
- Copy (exact):
  - daily_reminder: title `Time to practise with Maya`, body `Your {dailyGoal}-minute practice is waiting. One chat today keeps you improving.`, link `/dashboard`
  - streak_risk: title `Keep your {streak}-day streak`, body `You've practised {streak} days in a row. One quick chat today keeps it going.`, link `/dashboard`
  - winback_3d: title `Maya misses you`, body `It's been 3 days. A 2-minute chat today keeps your English fresh.`, link `/dashboard`
  - weekly (minutes > 0): title `Your week with Maya`, body `You practised {minutes} minutes on {days} days this week. Nice work. Ready for next week?`, link `/history`
  - weekly (minutes = 0): title `A new week with Maya`, body `No practice this week yet. A short chat today is a great restart.`, link `/dashboard`
  - `days` 1 → "1 day"; minutes rounded down; `dailyGoal` falls back to 10.
- [ ] **Step 1: Failing tests**: each wording above; no `{` left in any title/body; titles ≤ 80 and bodies ≤ 200 characters; every link matches `/^\/(?!\/)\S*$/`; "1 day" singular.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(notifications): reminder and weekly summary copy`.

### Task 4: Store reads for the scheduler

**Files:**
- Modify: `notification-store.ts`, `notification-store.memory.ts`, `notification-store.supabase.ts`; test `notification-store.supabase.spec.ts`

**Interfaces:**
- Produces on `NotificationStore`:
  - `listPushUserIds(): Promise<string[]>`: distinct `user_id` from `notification_devices` (paged by 1000).
  - `getPrefsMany(userIds: string[]): Promise<Map<string, PrefsRow>>` (missing = defaults, applied by the caller).
  - `practiceSessions(userIds: string[], since: Date): Promise<Map<string, PracticeSession[]>>` from `sessions` (`user_id`, `start_time`, `duration_seconds`), `start_time >= since`, `duration_seconds >= 60`.
  - `dailyGoals(userIds: string[]): Promise<Map<string, number>>` from `profiles.daily_goal_minutes`.
- [ ] **Step 1: Failing query-builder tests** (same fake as Phase 1): `practiceSessions filters by user ids, since and at least 60 s` (expects `in('user_id', …)`, `gte('start_time', …)`, `gte('duration_seconds', 60)`); `listPushUserIds returns each user once`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (both stores; chunk `in()` lists to 200 ids). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(notifications): store reads for the scheduler`.

### Task 5: Scheduler

**Files:**
- Create: `maya-backend/src/notifications/notification-scheduler.ts`, test `notification-scheduler.spec.ts`
- Modify: `notifications.module.ts` (provider), `notifications.controller.ts` + `dto/notifications.dto.ts` (admin run endpoint), `notifications.controller.spec.ts`

**Interfaces:**
- Consumes: Task 1 `sendToUser(..., { dedupeKey })`, Task 2 functions, Task 3 messages, Task 4 store reads.
- Produces: `NotificationScheduler.runDue(now: Date, opts?: { dryRun?: boolean }): Promise<RunReport>` with `RunReport { due: number; sent: number; skipped: number; duplicate: number; failed: number; planned: { userId: string; type: string }[] }` (`planned` only filled in dry runs); `@Cron('0 */15 * * * *')` handler that calls `runDue(new Date())` only when `NOTIFICATIONS_SCHEDULER === 'on'`; admin `POST /v1/admin/notifications/run-scheduler` body `{ dryRun?: boolean }` (AdminGuard; `dryRun` defaults to **true**).
- Rules: due daily nudge = `colomboHour(now) === (prefs.reminderHour ?? 18)` and reminders on; dedupe key `${type}:${colomboDate}`; weekly summary = Sunday and Colombo hour 18 and progress on; dedupe key `weekly_summary:${colomboDate}`; sessions loaded for the last 14 days; per-learner errors are caught and counted as `failed`; dry run sends and logs nothing.
- [ ] **Step 1: Failing tests** (memory store, recording fake sender, fixed clock):
  - `sends the daily reminder at the learner's hour and not an hour before` (reminderHour 18; 17:45 → 0 sends; 18:00 → 1).
  - `uses 18:00 when the learner never chose a time`.
  - `a second run in the same hour sends nothing more` (`duplicate` counted).
  - `picks the streak wording for a 2-day streak` (message title contains `2-day streak`).
  - `skips learners who practised today`.
  - `sends the weekly summary on Sunday at 18:00 only` (Sunday 2026-12-13 18:00 → sent; Saturday → not).
  - `one learner's error does not stop the others` (store throws for user A; user B still sent; report.failed = 1).
  - `dry run plans but sends and logs nothing`.
  - `the cron does nothing unless NOTIFICATIONS_SCHEDULER=on`.
  - controller: `run-scheduler is admin-only and dry-runs by default`.
- [ ] **Step 2: Run** `npx vitest run src/notifications` → FAIL.
- [ ] **Step 3: Implement.** Learners processed sequentially in batches of 200 ids.
- [ ] **Step 4: Run** → PASS; then full suite `npx vitest run --maxWorkers=2` → PASS.
- [ ] **Step 5: Commit** `feat(notifications): scheduler for reminders and the weekly summary`.

### Task 6: E1 — Premium offer right after minutes run out

**Files:**
- Modify: `maya-frontend/src/services/store/premium-store.ts`, `src/app/onboarding/call.tsx` (where `isMinutesExhausted` is known at call end), `src/app/onboarding/complete.tsx`

**Interfaces:**
- Produces: `PremiumStore.queueAfterCall(reason: 'daily_limit'): void` and `PremiumStore.openQueuedAfterCall(source: string): void` (opens `{ kind: 'premium', source, reason }` once, then clears).
- [ ] **Step 1:** When a call ends with `isMinutesExhausted`, call `queueAfterCall('daily_limit')`. On the complete screen, after it settles (same 1.5 s delay as the reminder ask), call `openQueuedAfterCall('call_complete')`. The reminder ask must not open over it (Phase 1 `show()` already checks `PremiumStore.getState().sheet`).
- [ ] **Step 2: Verify** `npx tsc --noEmit`, `npx expo lint <changed files>` (no new errors vs HEAD). No unit test: the store imports React Native modules (ledger ruling).
- [ ] **Step 3: Commit** `feat(premium): show the Premium offer right after daily minutes run out`.

### Task 7: Background web-push clicks reuse the open tab

**Files:**
- Modify: `maya-frontend/public/firebase-messaging-sw.js`

- [ ] **Step 1:** Register our `notificationclick` listener **before** `firebase.messaging()` (the SDK calls `stopImmediatePropagation`). Handle both our foreground notifications (`data.mayaLink`) and SDK ones (`data.FCM_MSG.data.link` / `.logId`): build `self.location.origin + link` (+ `?push=<logId>`), call `event.stopImmediatePropagation()`, focus an open app tab and `postMessage({ type: 'maya-push-click', link, logId })`, else `openWindow(url)`.
- [ ] **Step 2: Verify** `node --check public/firebase-messaging-sw.js`; `npx expo export -p web` contains it. Manual: tab in background → click → open tab comes to front on `/dashboard` (works on localhost too).
- [ ] **Step 3: Commit** `fix(notifications): background push clicks reuse the open app tab`.

### Task 8: Gate

- [ ] Full suites: backend `npx vitest run --maxWorkers=2`, frontend `npx vitest run` and `npx tsc --noEmit`, `npx expo export -p web`.
- [ ] `docs/gates/notifications-phase-2.md` (format of phase 1): done, verification, deploy order (036 → backend with `NOTIFICATIONS_SCHEDULER=on` on **one** server → web), manual test script (dry-run endpoint first, then one learner), known limits.
- [ ] Final whole-branch review (fresh reviewer), fix Critical/Important, report rulings and deferred minors. Stop for approval.
