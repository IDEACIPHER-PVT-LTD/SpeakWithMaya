# Notifications Phase 2 Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the five Phase 2 notifications behave as the approved behaviour doc says: Sinhala/English in Maya's voice, 20:00 streak, usual-hour reminders, quiet hours that hold, expiry and replace on device, 2-a-day cap, and a 14-day pause for the Premium offer after 3 dismissals.

**Architecture:** All changes stay inside the existing `maya-backend/src/notifications` module (pure helpers in `messages.ts`, `practice.ts`, `notification-policy.ts`; side effects in the service, store and scheduler) plus one migration, and a small change to the frontend Premium offer flow. Held messages are `deferred` rows in `notification_log` that the existing 15-minute scheduler run sends at 08:00.

**Tech Stack:** NestJS 11, Supabase (PostgREST), firebase-admin messaging, vitest; Expo/React Native frontend with vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-2-alignment-design.md` (follows the Claude Doc "How Maya's notifications behave", approved 2026-12-13).

## Global Constraints

- Sinhala is the default: `profiles.native_language` `sinhala` or missing → Sinhala; `english` and `tamil` → English.
- Wording is fixed by the spec's two wording tables: use the texts exactly, filling only `{streak}`, `{days}`, `{minutes}`, `{days_away}`. Every number comes from the learner's real activity at send time; none is typed into a template. English `{days}`/`{minutes}`/`{days_away}` carry unit and plural ("1 day", "4 days", "23 minutes"); Sinhala uses the bare number.
- Maya's voice: friendly companion, never system-like; reminder invites (no guilt), streak celebrates (no threat), win-back reconnects (no warning), no-practice encourages. No prices, no "Starter is free", never "Google" or "Gemini" in any message.
- Billing (`category: 'transactional'`) is never limited, held or deferred.
- Quiet hours 21:00–08:00 Asia/Colombo. Reminder hours 8–20. Streak at risk at 20:00. Default reminder hour 18.
- Expiry: daily reminder and streak at risk → next midnight Colombo; 3-day win-back → +2 days; weekly summary → +7 days; admin test → +1 hour.
- Caps (non-transactional push only): 2 a day (Colombo day), 5 a week. In-app rows never count toward push caps.
- Premium offer: hidden for 14 days after 3 dismissals in a row; Starter only; if the check fails, no offer.
- Backend tests: `cd maya-backend && npx vitest run <file>`; frontend: `cd maya-frontend && npx vitest run <file>`. Frontend also `npx tsc --noEmit` and `npx expo lint` before done.
- Never run SQL against production; migrations are applied locally with `docker exec -i supabase_db_maya-backend psql -U postgres -d postgres`.

## Review Focus

1. A learner whose sessions all start at 22:00–23:00 → usual hour clamps to 20, never a night reminder (Task 2 test).
2. The kill switch is turned on, or the learner turns reminders off, after a message was held overnight → the 08:00 run does not send it (Task 5 test).
3. Two servers run the scheduler at 08:00 → a held message is sent once (Task 4/5: `claimDeferred` test).
4. `native_language` is `tamil`, `english`, `null` or an unknown value → English, English, Sinhala, Sinhala (Task 1 test).
5. A Premium learner calls the offer endpoint → `show: false` and nothing logged (Task 7 test).

---

### Task 1: Wording in two languages, and expiry per type

**Files:**
- Modify: `maya-backend/src/notifications/messages.ts`
- Test: `maya-backend/src/notifications/messages.spec.ts`

**Interfaces:**
- Produces:
  - `export type Lang = 'en' | 'si'`
  - `export function languageOf(native: string | null | undefined): Lang`
  - `export function nudgeMessage(type: NudgeType, ctx: { streak: number; daysAway: number }, lang: Lang): PushMessage` (the `dailyGoal` ctx field is removed; the new texts don't use it; `daysAway` fills the win-back)
  - `export function weeklySummaryMessage(week: { minutes: number; days: number }, lang: Lang): PushMessage`
  - `export function expiryFor(type: string, now: Date): Date` (types: `daily_reminder`, `streak_risk`, `winback_3d`, `weekly_summary`, `admin_test`; unknown → +24 h)
  - Links unchanged: nudges `/dashboard`; weekly `/history` when minutes > 0, else `/dashboard`.

- [ ] **Step 1: Write the failing tests** (replace the wording tests in `messages.spec.ts`)

```ts
it('languageOf maps profile values', () => {
  expect(languageOf('sinhala')).toBe('si');
  expect(languageOf(null)).toBe('si');
  expect(languageOf(undefined)).toBe('si');
  expect(languageOf('klingon')).toBe('si');
  expect(languageOf('english')).toBe('en');
  expect(languageOf('tamil')).toBe('en');
});
it('Sinhala daily reminder is the user text', () => {
  expect(nudgeMessage('daily_reminder', { streak: 0, daysAway: 1 }, 'si')).toMatchObject({
    title: 'අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀',
    body: 'මායා එක්ක පොඩි chat එකක් දාමුද? විනාඩි කිහිපයක් English කතා කරමු! 😊',
    link: '/dashboard',
  });
});
it('streak fills the number in both languages', () => {
  expect(nudgeMessage('streak_risk', { streak: 5, daysAway: 1 }, 'si').title).toBe('ඔයාගේ දවස් 5 streak එක! 🔥');
  expect(nudgeMessage('streak_risk', { streak: 5, daysAway: 1 }, 'en').title).toBe('Your 5-day streak! 🔥');
});
it('win-back uses the real days away', () => {
  expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 3 }, 'si').body).toContain('දවස් 3ක් නේද?');
  expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 3 }, 'en').body).toContain("It's been 3 days since");
  expect(nudgeMessage('winback_3d', { streak: 0, daysAway: 1 }, 'en').body).toContain("It's been 1 day since");
});
it('weekly summary pluralises in English only', () => {
  expect(weeklySummaryMessage({ minutes: 23.7, days: 4 }, 'en').body.startsWith('4 days, 23 minutes!')).toBe(true);
  expect(weeklySummaryMessage({ minutes: 1, days: 1 }, 'en').body.startsWith('1 day, 1 minute!')).toBe(true);
  expect(weeklySummaryMessage({ minutes: 23, days: 4 }, 'si').body.startsWith('දවස් 4ක්, විනාඩි 23ක්!')).toBe(true);
  expect(weeklySummaryMessage({ minutes: 0, days: 0 }, 'si').title).toBe('මේ සතියේ අපි ආයෙත් පටන් ගමුද? ✨');
});
it('no message leaves a placeholder or names Google/Gemini', () => {
  for (const lang of ['en', 'si'] as const) {
    const all = [
      ...(['daily_reminder', 'streak_risk', 'winback_3d'] as const).map((t) => nudgeMessage(t, { streak: 3, daysAway: 3 }, lang)),
      weeklySummaryMessage({ minutes: 10, days: 2 }, lang),
      weeklySummaryMessage({ minutes: 0, days: 0 }, lang),
    ];
    for (const m of all) {
      expect(`${m.title} ${m.body}`).not.toMatch(/[{}]|google|gemini/i);
    }
  }
});
it('expiryFor', () => {
  const now = new Date('2026-12-13T09:00:00+05:30');
  expect(expiryFor('daily_reminder', now).toISOString()).toBe(new Date('2026-12-14T00:00:00+05:30').toISOString());
  expect(expiryFor('streak_risk', now).toISOString()).toBe(new Date('2026-12-14T00:00:00+05:30').toISOString());
  expect(expiryFor('winback_3d', now).getTime() - now.getTime()).toBe(2 * 86_400_000);
  expect(expiryFor('weekly_summary', now).getTime() - now.getTime()).toBe(7 * 86_400_000);
  expect(expiryFor('admin_test', now).getTime() - now.getTime()).toBe(3_600_000);
});
```

- [ ] **Step 2: Run** `cd maya-backend && npx vitest run src/notifications/messages.spec.ts` → Expected: FAIL (`languageOf` not exported).
- [ ] **Step 3: Implement** the Produces list in `messages.ts`, with all ten texts copied from the spec's wording tables. Keep `NUDGE_COOLDOWN_HOURS` and `WEEKLY_COOLDOWN_HOURS`. Remove `DEFAULT_DAILY_GOAL`.
- [ ] **Step 4: Run** the same command → Expected: PASS. Then `npx tsc --noEmit -p tsconfig.json 2>&1 | grep src/notifications` → errors only in the scheduler call sites (fixed in Task 6).
- [ ] **Step 5: Commit** `feat(notifications): Sinhala and English wording in Maya's voice, expiry per type`.

### Task 2: Usual practice hour and the reminder hour

**Files:**
- Modify: `maya-backend/src/notifications/practice.ts`
- Test: `maya-backend/src/notifications/practice.spec.ts`

**Interfaces:**
- Produces:
  - `export function usualPracticeHour(sessions: PracticeSession[]): number | null` — Colombo start hour of the last 10 sessions of ≥ 60 s (newest by `startTime`); lower median (sorted hours, index `floor((n - 1) / 2)`); none → null.
  - `export function reminderHourOf(picked: number | null | undefined, usual: number | null): number` — picked in 8–20 wins; else usual clamped to 8–20; else 18. (Moved here from the scheduler and exported; the scheduler's private copy is deleted in Task 6.)

- [ ] **Step 1: Write the failing tests**

```ts
const at = (iso: string, s = 120) => ({ startTime: new Date(iso), durationSeconds: s });
it('usual hour is the lower median of the last 10 sessions (Colombo)', () => {
  expect(usualPracticeHour([at('2026-12-01T19:10:00+05:30'), at('2026-12-02T20:30:00+05:30'), at('2026-12-03T07:00:00+05:30')])).toBe(19);
  expect(usualPracticeHour([])).toBeNull();
  expect(usualPracticeHour([at('2026-12-01T19:00:00+05:30', 30)])).toBeNull(); // shorter than 60 s
});
it('only the newest 10 sessions count', () => {
  const old = Array.from({ length: 10 }, (_, i) => at(`2026-11-0${(i % 9) + 1}T09:00:00+05:30`));
  const recent = Array.from({ length: 10 }, (_, i) => at(`2026-12-${String(i + 10).padStart(2, '0')}T18:00:00+05:30`));
  expect(usualPracticeHour([...old, ...recent])).toBe(18);
});
it('reminderHourOf: picked wins, usual is clamped, default 18', () => {
  expect(reminderHourOf(12, 19)).toBe(12);
  expect(reminderHourOf(null, 19)).toBe(19);
  expect(reminderHourOf(null, 23)).toBe(20); // Review Focus 1
  expect(reminderHourOf(null, 6)).toBe(8);
  expect(reminderHourOf(22, null)).toBe(18); // invalid pick ignored
  expect(reminderHourOf(null, null)).toBe(18);
});
```

- [ ] **Step 2: Run** `npx vitest run src/notifications/practice.spec.ts` → FAIL (not exported).
- [ ] **Step 3: Implement** both functions in `practice.ts` (reuse the module's Colombo formatter; add an hour formatter alongside `colomboDay`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(notifications): usual practice hour, picked hour wins`.

### Task 3: Expiry and replace on the device

**Files:**
- Modify: `maya-backend/src/notifications/senders/push-sender.ts`, `maya-backend/src/notifications/senders/fcm-push.sender.ts`
- Test: `maya-backend/src/notifications/senders/fcm-push.sender.spec.ts`

**Interfaces:**
- Produces: `PushMessage` gains `ttlSeconds?: number` and `tag?: string`. When set, the FCM multicast message carries:
  - `android: { ttl: ttlSeconds * 1000, notification: { tag } }`
  - `webpush: { headers: { TTL: String(ttlSeconds) }, notification: { tag }, fcmOptions: { link } }`
  - `apns: { headers: { 'apns-expiration': String(nowSec + ttlSeconds), 'apns-collapse-id': tag } }`
  - Neither set → the message is exactly as today.

- [ ] **Step 1: Write the failing test** in `fcm-push.sender.spec.ts` (use the spec's existing fake `sendEachForMulticast`):

```ts
it('carries expiry and a replace tag on every platform', async () => {
  await sender.send(['t1'], { title: 'a', body: 'b', link: '/dashboard', ttlSeconds: 600, tag: 'maya-daily_reminder' });
  const m = calls[0];
  expect(m.android).toMatchObject({ ttl: 600_000, notification: { tag: 'maya-daily_reminder' } });
  expect(m.webpush).toMatchObject({ headers: { TTL: '600' }, notification: { tag: 'maya-daily_reminder' } });
  expect(m.apns?.headers?.['apns-collapse-id']).toBe('maya-daily_reminder');
  expect(Number(m.apns?.headers?.['apns-expiration'])).toBeGreaterThan(Date.now() / 1000);
});
it('leaves the message unchanged without ttl or tag', async () => {
  await sender.send(['t1'], { title: 'a', body: 'b', link: '/dashboard' });
  expect(calls[0].android).toBeUndefined();
  expect(calls[0].apns).toBeUndefined();
});
```

- [ ] **Step 2: Run** `npx vitest run src/notifications/senders/fcm-push.sender.spec.ts` → FAIL.
- [ ] **Step 3: Implement** in `sendChunk`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(notifications): push expiry and replace tag`.

### Task 4: Migration and store

**Files:**
- Create: `maya-backend/src/database/038_notification_defer_and_offer.sql`
- Modify: `maya-backend/src/notifications/notification-store.ts`, `notification-store.supabase.ts`, `notification-store.memory.ts`
- Test: `maya-backend/src/notifications/notification-store.supabase.spec.ts` (and the memory store via the service tests in Task 5)

**Interfaces:**
- Migration: `notification_log` gains `send_after timestamptz null`, `expires_at timestamptz null`, `payload jsonb null`, `dismissed_at timestamptz null`; partial index `notification_log_deferred_idx on (send_after) where status = 'deferred'`. Idempotent (`IF NOT EXISTS`).
- Produces (store interface):
  - `NewLogRow` gains `channel?: 'push' | 'in_app'` (default `'push'`), `sendAfter?: Date | null`, `expiresAt?: Date | null`, `payload?: DeferredPayload | null`.
  - `export interface DeferredPayload { cooldownHours: number; message: PushMessage }`
  - `export interface DeferredRow { id: string; userId: string; type: string; category: Category; dedupeKey: string | null; expiresAt: Date | null; payload: DeferredPayload }`
  - `recentLog(userId, since)` now returns **push rows only** (`channel = 'push'`).
  - `nativeLanguages(userIds: string[]): Promise<Map<string, string>>` — `profiles.native_language`; missing learners absent.
  - `dueDeferred(now: Date, limit: number): Promise<DeferredRow[]>` — `status = 'deferred' and send_after <= now`, oldest first.
  - `claimDeferred(id: string): Promise<boolean>` — `update … set status = 'sending', sent_at = now() where id = $1 and status = 'deferred'`; true only if a row changed.
  - `markLog(userId, logId, field: 'opened' | 'clicked' | 'dismissed', at)` — `dismissed` sets `dismissed_at`, once.
  - `recentOffers(userId: string, type: string, limit: number): Promise<{ sentAt: Date; clickedAt: Date | null; dismissedAt: Date | null }[]>` — `channel = 'in_app'`, newest first.
  - `planTier(userId: string): Promise<string | null>` — `profiles.plan_tier`.

- [ ] **Step 1: Write the failing tests** in `notification-store.supabase.spec.ts`, following its existing fake-client pattern: `recentLog` filters `channel` = `push`; `claimDeferred` returns false when the update matched no row (Review Focus 3); `markLog(..., 'dismissed')` writes `dismissed_at` only where it is null; `insertLog` writes `channel`, `send_after`, `expires_at`, `payload` when given.
- [ ] **Step 2: Run** `npx vitest run src/notifications/notification-store.supabase.spec.ts` → FAIL.
- [ ] **Step 3: Implement** the migration, the interface, the Supabase store and the memory store (memory: same semantics; `claimDeferred` flips status in place).
- [ ] **Step 4: Run** → PASS. Apply the migration locally: `docker exec -i supabase_db_maya-backend psql -U postgres -d postgres < maya-backend/src/database/038_notification_defer_and_offer.sql` → `ALTER TABLE` / `CREATE INDEX`, no errors.
- [ ] **Step 5: Commit** `feat(notifications): store for held messages, in-app offers and languages (migration 038)`.

### Task 5: Policy and service: 2-a-day cap, quiet hours hold, expiry on send

**Files:**
- Modify: `maya-backend/src/notifications/notification-policy.ts`, `notifications.service.ts`
- Test: `notification-policy.spec.ts`, `notifications.service.spec.ts`

**Interfaces:**
- Consumes: Task 3 `PushMessage.ttlSeconds/tag`; Task 4 store methods.
- Produces:
  - `export function quietHoursEnd(now: Date): Date` (policy) — the next 08:00 Colombo at or after `now`.
  - `decide()` adds the daily cap: 2 or more non-transactional `sent` rows on the same Colombo day → `skip('daily_cap')`. Existing rules unchanged.
  - `OutgoingNotification` gains `expiresAt: Date` (required).
  - `sendToUser` on `quiet_hours`: if `n.expiresAt <= quietHoursEnd(now)` → log `skipped:expired` (keeps the dedupe key); else log a `deferred` row with `sendAfter = quietHoursEnd(now)`, `expiresAt`, `payload = { cooldownHours, message }` and the dedupe key; returns `{ logId, status: 'deferred' }`.
  - Every real send passes `ttlSeconds = max(60, floor((expiresAt - now) / 1000))` and `tag = 'maya-' + type`.
  - `sendDueDeferred(now: Date): Promise<{ sent: number; skipped: number; expired: number; failed: number }>` — for each `dueDeferred(now, 200)` row: expired (`expiresAt <= now`) → `finishLog(id, 'expired', 0)`; else `claimDeferred` (false → skip it); then re-run `decide()` with the current prefs, kill switch and log (the row itself is no longer `sent`, so it does not count); not allowed → `finishLog(id, 'skipped:<reason>', 0)`; allowed → send to the learner's tokens with the stored message and `finishLog` as `sendToUser` does.
  - The admin test route passes `expiresAt = expiryFor('admin_test', now)`.

- [ ] **Step 1: Write the failing tests**

```ts
// policy
it('daily cap: a third non-billing push the same day is skipped', () => { /* two 'sent' reminders/progress today → decide(...).reason === 'daily_cap' */ });
it('quietHoursEnd', () => {
  expect(quietHoursEnd(new Date('2026-12-13T23:30:00+05:30')).toISOString()).toBe(new Date('2026-12-14T08:00:00+05:30').toISOString());
  expect(quietHoursEnd(new Date('2026-12-13T06:00:00+05:30')).toISOString()).toBe(new Date('2026-12-13T08:00:00+05:30').toISOString());
});
// service (MemoryNotificationStore + fake sender + fixed clock)
it('at 22:00 a message that lasts past 08:00 is held, then sent at 08:00 with ttl and tag', async () => { /* status 'deferred'; sendDueDeferred(08:05) → sender called once with tag 'maya-weekly_summary' and ttlSeconds > 0 */ });
it('a message expiring before 08:00 is dropped as skipped:expired', async () => {});
it('a held message is not sent if the kill switch is on at 08:00', async () => {}); // Review Focus 2
it('a held message is not sent if the learner turned reminders off', async () => {}); // Review Focus 2
it('a held message is sent once when two runs race', async () => { /* two sendDueDeferred in parallel → sender called once */ }); // Review Focus 3
it('billing is never held at night', async () => { /* transactional at 23:00 → sent now */ });
```

Each test body asserts the status string and the fake sender's call count; write them out in full.

- [ ] **Step 2: Run** `npx vitest run src/notifications/notification-policy.spec.ts src/notifications/notifications.service.spec.ts` → FAIL.
- [ ] **Step 3: Implement** in policy and service (extract the shared "send to tokens and finish the log" part of `sendToUser` into one private method used by both paths).
- [ ] **Step 4: Run** → PASS, and the whole notifications folder: `npx vitest run src/notifications` → PASS.
- [ ] **Step 5: Commit** `feat(notifications): 2-a-day cap, quiet hours hold until 08:00, expiry on send`.

### Task 6: Scheduler: language, 20:00 streak, usual hour, held messages

**Files:**
- Modify: `maya-backend/src/notifications/notification-scheduler.ts`
- Test: `maya-backend/src/notifications/notification-scheduler.spec.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 5.
- Behaviour:
  - Only runs the nudge/weekly pass when the Colombo hour is 8–20.
  - For each batch: load prefs, sessions (last 14 days) and `nativeLanguages` for the **whole batch**; per learner `type = chooseDailyNudge(...)`; due when `type === 'streak_risk' ? hour === 20 : hour === reminderHourOf(prefs.reminderHour, usualPracticeHour(sessions))`.
  - Messages built with `languageOf(nativeLanguage)`, `streak = streakEndingYesterday(days, today)`, `daysAway = daysSinceLastPractice(days, today)`; `expiresAt = expiryFor(type, now)`.
  - Weekly summary unchanged in timing (Sunday 18:00), now with language and expiry.
  - Not a dry run → after the pass, `await this.notifications.sendDueDeferred(now)` and add its counts to the report (`sent`, `skipped`, `failed`; expired counts as skipped).
  - The private `reminderHourOf` and `DEFAULT_REMINDER_HOUR` move to `practice.ts` (Task 2); `dailyGoals` is no longer called.

- [ ] **Step 1: Write the failing tests**

```ts
it('streak learner gets streak_risk at 20:00, not at their reminder hour', async () => {});
it('learner with no pick gets the reminder at their usual hour', async () => {}); // sessions at 19:xx → due at 19, not 18
it('picked hour wins over the usual hour', async () => {});
it('sends in Sinhala by default and English for native_language english', async () => {});
it('numbers come from the learner\'s sessions', async () => {}); // 4-day streak seeded → title contains 4; weekly minutes = sum of session seconds / 60, floored
it('a run at 08:05 sends held messages', async () => {});
it('nothing is due at 22:00', async () => {});
```

Each asserts the fake sender's titles (exact text from the spec table) and call count.

- [ ] **Step 2: Run** `npx vitest run src/notifications/notification-scheduler.spec.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/notifications` → PASS; `npx tsc --noEmit -p tsconfig.json 2>&1 | grep src/notifications` → no output.
- [ ] **Step 5: Commit** `feat(notifications): scheduler uses language, 20:00 streak, usual hour and sends held messages`.

### Task 7: Premium offer endpoint and dismissed events

**Files:**
- Modify: `maya-backend/src/notifications/dto/notifications.dto.ts`, `notifications.controller.ts`, `notifications.service.ts`
- Test: `notifications.controller.spec.ts`, `notifications.service.spec.ts`

**Interfaces:**
- Produces:
  - `NotificationEventDto.event`: `'opened' | 'clicked' | 'dismissed'`.
  - `POST /v1/notifications/in-app/premium-offer` (signed-in learner, same auth as the other learner routes) → `{ show: boolean; logId?: string }`.
  - `NotificationsService.premiumOffer(userId: string): Promise<{ show: boolean; logId?: string }>`:
    - `planTier` not `starter` and not null → `{ show: false }`, nothing logged;
    - `recentOffers(userId, 'premium_offer', 3)`: 3 rows, all `dismissedAt` set, none `clickedAt`, newest `dismissedAt` within 14 days → `{ show: false }`;
    - else insert `{ type: 'premium_offer', category: 'offers', channel: 'in_app', status: 'shown' }` → `{ show: true, logId }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('shows the offer to a Starter learner and logs it in-app', async () => {});
it('hides it for 14 days after 3 dismissals in a row', async () => {}); // 3 dismissed, newest 13 days ago → false; 15 days ago → true
it('a click resets the count', async () => {}); // newest row clicked → true
it('never shows it to Premium learners and logs nothing', async () => {}); // Review Focus 5
it('in-app offer rows do not count toward push caps', async () => {}); // 2 in-app rows today, then a reminder push → sent
it('controller accepts dismissed events', async () => {});
```

- [ ] **Step 2: Run** `npx vitest run src/notifications/notifications.service.spec.ts src/notifications/notifications.controller.spec.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run --maxWorkers=2` (whole backend) → all pass except the 4 known skips.
- [ ] **Step 5: Commit** `feat(notifications): Premium offer pauses 14 days after 3 dismissals`.

### Task 8: Frontend: ask before showing the offer, report dismiss and click

**Files:**
- Modify: `maya-frontend/src/services/notifications/notifications-api.ts`, `maya-frontend/src/services/store/premium-store.ts`, `maya-frontend/src/components/premium/plan-popups-host.tsx`
- Test: `maya-frontend/src/services/store/premium-offer.test.ts` (new)

**Interfaces:**
- Consumes: Task 7 endpoint and `dismissed` event.
- Produces:
  - `checkPremiumOffer(): Promise<{ show: boolean; logId?: string }>` — any error → `{ show: false }`.
  - `reportNotificationEvent(logId, event: 'opened' | 'clicked' | 'dismissed')`.
  - `PlanSheet` premium variant gains `offerLogId?: string`.
  - `PremiumStore.openQueuedAfterCall(source: string): Promise<void>` — takes the queued reason; none → return; `await checkPremiumOffer()`; `show` and no sheet open → open `{ kind: 'premium', source, reason, offerLogId }`.
  - Host: closing a premium sheet that has `offerLogId` without buying → `reportNotificationEvent(offerLogId, 'dismissed')`; `onPurchased` (any outcome) → `'clicked'` instead.

- [ ] **Step 1: Write the failing tests** (`vi.mock` the notifications-api module):

```ts
it('opens the offer when the server says show', async () => { /* queueAfterCall('daily_limit'); mock {show:true,logId:'L1'}; await openQueuedAfterCall('call_complete'); sheet.offerLogId === 'L1' */ });
it('does not open it when the server says no', async () => {});
it('does not open it when the check fails', async () => { /* mock rejects → no sheet */ });
```

- [ ] **Step 2: Run** `cd maya-frontend && npx vitest run src/services/store/premium-offer.test.ts` → FAIL.
- [ ] **Step 3: Implement**; `complete.tsx` already calls `openQueuedAfterCall` in a timer, so the returned promise is ignored there (`void`).
- [ ] **Step 4: Run** `npx vitest run` (all frontend) → PASS; `npx tsc --noEmit` → clean; `npx expo lint` → no new errors in changed files.
- [ ] **Step 5: Commit** `feat(premium): ask the server before the after-call offer; report dismiss and click`.

### Task 9: Gate report and local check

**Files:**
- Modify: `docs/gates/notifications-phase-2.md`

- [ ] **Step 1:** Restart nothing yourself: ask the user to restart the local backend (`ENV_FILE=.env.localdb`) so it picks up the changes.
- [ ] **Step 2:** With the test account (`84499b7b-f357-459a-a40f-3a3b1cf13954`, `native_language` default), run the scratch scheduler script at a simulated 20:05 tomorrow with a 2-day streak seeded locally → the phone shows "ඔයාගේ දවස් 2 streak එක! 🔥". Delete the test log rows afterwards.
- [ ] **Step 3:** Add a "Phase 2 alignment" section to the gate report: what changed (one line each), tests run with counts, the phone check, and "Sinhala texts are the user's own; native check done by the user".
- [ ] **Step 4: Commit** `docs(gates): Phase 2 aligned with the approved behaviour doc`.
