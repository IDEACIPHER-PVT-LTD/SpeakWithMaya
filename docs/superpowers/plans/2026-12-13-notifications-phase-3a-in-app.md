# Notifications Phase 3, Part A: In-app Channel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every learner in-app notifications.
- the bell with 30 days of history
- the Home strip on phone, and the urgent bar plus "For you" card on desktop
- the glass toast
- the "Your week" sheet or side panel

A message goes in-app instead of as a push while the learner is in the app.

**Architecture:**
- **Store:** a new `notification_inbox` table behind an `InboxStore` interface (Supabase plus memory, like `NotificationStore`).
- **Service:** `InboxService` creates, lists and changes items and tells the learner's open sockets through the existing `/events` gateway (`EventsService`).
- **Routing:** `NotificationsService.notify()` always writes the inbox item, then sends the push only when the learner has no open socket. The scheduler switches from `sendToUser` to `notify`.
- **Frontend:** a small inbox store fed by `GET /inbox` and socket events, plus pure selectors (tested) and the UI components from the approved canvas.

**Tech Stack:** NestJS 11, Supabase (Postgres), vitest (backend and frontend), Expo SDK 57 / React Native + RN Web, the existing `ws` events gateway.

**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part A). Designs: https://claude.ai/artifact/5JQpvhzyAaMSYKEPGztj7s. The boards used are HomeStack, WeekSheet, LiveToast, Main, DesktopStrip, DesktopWeek, DesktopToast and DesktopInbox.

## Global Constraints

- **Language.** In-app message text (title, body, button) is Sinhala only, for every learner, except the weekly report card, which stays in English as on the canvas (user, 2026-12-13). The app's own chrome stays in the app's current language (English): "Notifications", "Mark all as read", "Today", "Earlier", "Messages stay here for 30 days." Push text is unchanged (one Sinhala-English mix text per type).
- **Kept 30 days.** Items older than 30 days are never returned and are deleted by the scheduler.
- **Surfaces.**
  - `urgent` items cannot be dismissed. They leave only when resolved or expired.
  - At most 3 `urgent` + `foryou` items show in the strip or card.
  - The toast hides after 4 s and never shows on a call route (`/call` or `/onboarding/call`). It waits until the learner leaves the call.
- **Quiet hours and caps** apply to push only. In-app items are created at any time and never count toward push caps.
- **User-facing text says "Maya"**, never Google or Gemini.
- **Look.** It follows the canvas exactly: brand `#0D4EFD`, popup radius 28, button height 52 / radius 16, strip min height 64, ✕ 32 px, the toast at the top (phone) or bottom right (desktop), the "For you" card at the hero's height on desktop.
- **Migration.** `039_notification_inbox.sql` runs on production before the backend deploy, after 035–038.
- **Repo rules.** Never edit `android/` or `ios/` by hand. Run `npx tsc --noEmit` and the test suites before declaring a task done. The branch stays local: no push.

## Review Focus

1. **Two tabs or devices open.** Reading or dismissing in one must update the other through `notification.changed`. Tested in Task 4 (service emits) and Task 6 (store applies).
2. **The learner goes offline between the presence check and the send.** The item is still in the bell, so nothing is lost. Tested in Task 4 ("online: no push, item stored").
3. **A push the learner opens.** It marks the matching inbox item read (`markEvent` → `markReadByLog`). Tested in Task 4.
4. **Dismissing an `urgent` item through the API** is refused with 400, not silently accepted. Tested in Task 5.
5. **An expired item.** It never shows in the strip, the card or the bell, even before the purge runs. Tested in Task 2 (store filter) and Task 6 (selector).

---

### Task 1: Migration 039 and the InboxStore

**Files:**
- Create: `maya-backend/src/database/039_notification_inbox.sql`
- Create: `maya-backend/src/notifications/inbox-store.ts`
- Create: `maya-backend/src/notifications/inbox-store.memory.ts`
- Create: `maya-backend/src/notifications/inbox-store.supabase.ts`
- Test: `maya-backend/src/notifications/inbox-store.memory.spec.ts`
- Test: `maya-backend/src/notifications/inbox-store.supabase.spec.ts` (same `fakeDb` proxy pattern as `notification-store.supabase.spec.ts`)

**Interfaces:**
- Produces:

```ts
export type Surface = 'urgent' | 'foryou' | 'toast' | 'bell';
export type InboxActionKind = 'week' | 'premium' | 'hint_packs' | 'route';
// The Your week view's button is not an inbox action: it uses PracticeIntent (Task 7).
export interface InboxAction { kind: InboxActionKind; target?: string }
export interface NewInboxItem {
  userId: string; type: string; category: Category; surface: Surface; priority: number;
  title: string; body: string; cta: string | null; action: InboxAction | null;
  groupKey: string; logId: string | null; payload: Record<string, unknown> | null;
  createdAt: Date; expiresAt: Date | null;
}
export interface InboxItem extends Omit<NewInboxItem, 'userId'> {
  id: string; readAt: Date | null; dismissedAt: Date | null; resolvedAt: Date | null;
}
export interface InboxStore {
  insert(item: NewInboxItem): Promise<InboxItem>;
  /** Not resolved, not expired at `now`, created after `now - 30 days`; newest first. */
  list(userId: string, now: Date): Promise<InboxItem[]>;
  markRead(userId: string, id: string, at: Date): Promise<boolean>;      // true if it changed
  markAllRead(userId: string, at: Date): Promise<string[]>;            // ids changed
  dismiss(userId: string, id: string, at: Date): Promise<'ok' | 'not_found' | 'urgent'>;
  markReadByLog(userId: string, logId: string, at: Date): Promise<string | null>; // id changed
  resolve(userId: string, groupKey: string, at: Date): Promise<string[]>;
  purge(before: Date): Promise<number>;
}
export const INBOX_STORE = Symbol('INBOX_STORE');
```

- [ ] **Step 1: Write the migration.** Follow 038's style: a header comment and "Safe to re-run".
  - Table `public.notification_inbox`:
    - `id uuid pk default gen_random_uuid()`
    - `user_id uuid not null`
    - `type text not null`
    - `category text not null`
    - `surface text not null check (surface in ('urgent','foryou','toast','bell'))`
    - `priority int not null default 0`
    - `title text not null`
    - `body text not null`
    - `cta text null`
    - `action jsonb null`
    - `group_key text not null`
    - `log_id uuid null`
    - `payload jsonb null`
    - `created_at timestamptz not null default now()`
    - `expires_at timestamptz null`
    - `read_at timestamptz null`
    - `dismissed_at timestamptz null`
    - `resolved_at timestamptz null`
  - Indexes: `(user_id, created_at desc)`, partial on `(log_id)` where `log_id is not null`, and `(created_at)` for the purge.
  - `ALTER TABLE … ENABLE ROW LEVEL SECURITY;`, with no policies (the backend uses the service key, as 035 does).
- [ ] **Step 2: Apply it locally.**
  - Run: `docker exec -i supabase_db_maya-backend psql -U postgres < maya-backend/src/database/039_notification_inbox.sql`
  - Expected: `CREATE TABLE`, `CREATE INDEX` ×3, `ALTER TABLE`, with no errors. Never run it against the database in `maya-backend/.env`, which is production.
- [ ] **Step 3: Write the failing memory-store tests** in `inbox-store.memory.spec.ts`:
  - `list leaves out expired, resolved and 30-day-old items, newest first`: insert 4 items for `u1` (expired yesterday; resolved; created 31 days ago; fresh). `list('u1', now)` returns only the fresh one.
  - `dismiss refuses urgent items`: `dismiss` of an `urgent` item returns `'urgent'`, and `dismissedAt` stays null. A `foryou` item returns `'ok'`.
  - `markReadByLog marks the item with that log id`: it returns the id, and a second call returns `null`.
  - `markAllRead returns only the ids it changed`.
  - `resolve sets resolvedAt on every unresolved item with the group key`.
  - `a learner cannot touch another learner's item`: `markRead('u2', idOfU1)` returns `false`.
- [ ] **Step 4: Run it to make sure it fails.**
  - Run: `cd maya-backend && npx vitest run src/notifications/inbox-store.memory.spec.ts`
  - Expected: FAIL, "Cannot find module './inbox-store.memory.js'".
- [ ] **Step 5: Implement `inbox-store.ts` (the types above) and `MemoryInboxStore`.** The memory store is an array plus an id counter.
- [ ] **Step 6: Write the failing Supabase tests.**
  - `list filters in SQL`: the calls contain `['eq',['user_id','u1']]`, `['is',['resolved_at',null]]`, `['gte',['created_at', <now-30d ISO>]]`, `['or',['expires_at.is.null,expires_at.gt.<now ISO>']]`, `['order',['created_at',{ascending:false}]]`.
  - `dismiss sends a filter on surface`: the update has `['neq',['surface','urgent']]`. When no row changes, the store reads the row to tell `'urgent'` from `'not_found'`.
- [ ] **Step 7: Implement `SupabaseInboxStore(db)`** with the same `check(op, error)` helper style as `SupabaseNotificationStore`, mapping snake_case to camelCase. Run both spec files.
  - Expected: PASS.
- [ ] **Step 8: Commit.**

```bash
git add maya-backend/src/database/039_notification_inbox.sql maya-backend/src/notifications/inbox-store*.ts
git commit -m "feat(notifications): inbox table and store for in-app messages"
```

### Task 2: In-app message texts

**Files:**
- Create: `maya-backend/src/notifications/in-app-messages.ts`
- Test: `maya-backend/src/notifications/in-app-messages.spec.ts`

**Interfaces:**
- Consumes: `Surface`, `InboxAction` (Task 1); `Category` (notification-policy); `expiryFor` (messages.ts).
- Produces:

```ts
export interface WeekStats { days: number; minutes: number; xp: number; practisedDays: string[] /* YYYY-MM-DD, Colombo */ ; from: string; to: string }
export type InAppType = 'daily_reminder' | 'streak_risk' | 'winback_3d' | 'weekly_report' | 'admin_test';
export interface InAppContent { surface: Surface; priority: number; title: string; body: string; cta: string | null; action: InboxAction | null; payload: Record<string, unknown> | null }
export function inAppMessage(type: InAppType, ctx: { streak: number; daysAway: number; week?: WeekStats }): InAppContent;
```

- [ ] **Step 1: Write the failing tests.**
  - `daily_reminder` → surface `bell`, title `'අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀'`, `cta` null, action `{kind:'route',target:'/dashboard'}`.
  - `streak_risk` with streak 3 → surface `bell`, title `'ඔයාගේ දවස් 3ක streak එක නැති කරගන්න එපා! 🔥'`.
  - `winback_3d` with daysAway 3 → surface `bell`, body contains `'දවස් 3ක් වෙනවා නේද?'`.
  - `weekly_report` with `{days:4, minutes:23, xp:120, …}` → surface `foryou`, priority 30, title `'Your week with Maya'`, body `'4 days · 23 minutes · +120 XP'`, cta `'View'`, action `{kind:'week'}`, payload equals the week stats.
  - `weekly_report` with 1 day, 1 minute, 0 XP → body `'1 day · 1 minute'` (XP left out when 0, singular forms).
  - `weekly_report` with 0 minutes → surface `bell` (no Home card: the hero's own button is right there), title `'Your week with Maya'`, body `'No chats yet this week.'`, cta null, action null.
- [ ] **Step 2: Run it to make sure it fails.**
  - Run: `npx vitest run src/notifications/in-app-messages.spec.ts`
  - Expected: FAIL, module not found.
- [ ] **Step 3: Implement `inAppMessage`.**
  - Bell items reuse `nudgeMessage(type, ctx, 'si')`'s title and body, so the texts never drift apart.
  - Priorities: `urgent` 100 (Part B), `weekly_report` 30, `bell` 0.
  - `admin_test` → surface `toast`, title `'Test notification'`, body `'මේ test එකක්.'`.
- [ ] **Step 4: Run it and make sure it passes.** Expected: PASS.
- [ ] **Step 5: Commit.**

```bash
git add maya-backend/src/notifications/in-app-messages*.ts
git commit -m "feat(notifications): Sinhala in-app texts for the Phase 2 types and the weekly report"
```

### Task 3: Presence and socket events

**Files:**
- Modify: `maya-backend/src/realtime/events.service.ts`
- Test: `maya-backend/src/realtime/events.service.spec.ts`

**Interfaces:**
- Produces:
  - `ServerEventType` gains `'notification.new' | 'notification.changed'`.
  - `EventsService.isOnline(userId: string): boolean`.

- [ ] **Step 1: Write the failing tests.**
  - `isOnline is true while the learner has an open socket and false after unregister`: use `register(fakeSocket, {userId:'u1'})` → `true`; `unregister(fakeSocket,'u1')` → `false`.
  - `admin-only sockets do not count`.
- [ ] **Step 2: Run them to make sure they fail.**
  - Run: `npx vitest run src/realtime/events.service.spec.ts`
  - Expected: FAIL, "isOnline is not a function".
- [ ] **Step 3: Implement.** `isOnline(userId)` returns `(this.byUser.get(userId)?.size ?? 0) > 0`. Add a comment that it is in-process: production has one server (spec, 2026-12-13), and a second server needs a shared presence store first.
- [ ] **Step 4: Run them and make sure they pass. Then commit.**

```bash
git commit -am "feat(realtime): presence check and notification event types"
```

### Task 4: InboxService and routing in NotificationsService

**Files:**
- Create: `maya-backend/src/notifications/inbox.service.ts`
- Modify: `maya-backend/src/notifications/notifications.service.ts`
- Modify: `maya-backend/src/notifications/notifications.module.ts` (provide `INBOX_STORE` with `SupabaseInboxStore` on the same Supabase client, and `InboxService`; export both)
- Test: `maya-backend/src/notifications/inbox.service.spec.ts`
- Test: `maya-backend/src/notifications/notifications.service.spec.ts` (new `describe('notify')`)

**Interfaces:**
- Consumes: `InboxStore`, `INBOX_STORE` (Task 1); `inAppMessage`, `InAppType`, `WeekStats` (Task 2); `EventsService.isOnline`, `notifyUser` (Task 3).
- Produces:

```ts
// inbox.service.ts
export interface InboxView { items: InboxItemDto[]; unread: number }
export interface InboxItemDto { id: string; type: string; surface: Surface; priority: number; title: string; body: string; cta: string | null; action: InboxAction | null; payload: Record<string, unknown> | null; createdAt: string; expiresAt: string | null; read: boolean }
export class InboxService {
  add(item: NewInboxItem): Promise<InboxItemDto>;          // stores, then notifyUser(userId,'notification.new',{item})
  list(userId: string): Promise<InboxView>;
  read(userId: string, id: string): Promise<void>;          // emits notification.changed {id, read:true} when it changed
  readAll(userId: string): Promise<void>;                   // one notification.changed {ids, read:true}
  dismiss(userId: string, id: string): Promise<'ok' | 'not_found' | 'urgent'>; // emits {id, dismissed:true}
  readByLog(userId: string, logId: string): Promise<void>;
  resolve(userId: string, groupKey: string): Promise<void>; // emits {ids, resolved:true}
  purge(now: Date): Promise<number>;                        // deletes created_at < now - 30 days
}
// notifications.service.ts
export interface NotifyInput { type: InAppType; ctx: { streak: number; daysAway: number; week?: WeekStats }; push: OutgoingNotification | null }
notify(userId: string, input: NotifyInput): Promise<{ inboxId: string; push: string /* 'in_app' | sendToUser status | 'none' */ }>;
```

- [ ] **Step 1: Write the failing InboxService tests.** Use `MemoryInboxStore`, a spy `EventsService` and a fixed clock.
  - `add stores the item and emits notification.new to the learner`.
  - `read emits notification.changed only when something changed` (the second read emits nothing).
  - `dismiss of an urgent item returns 'urgent' and emits nothing`.
  - `list counts unread items only`.
  - `purge removes items older than 30 days`.
- [ ] **Step 2: Write the failing `notify` tests** in `notifications.service.spec.ts`. Build the service with memory stores, the fake push sender and a stub events service.
  - `online: no push, item stored`: `isOnline → true`. Result `push === 'in_app'`, `sender.calls.length === 0`, one inbox item, and one `notification_log` row with `channel: 'in_app'`, `status: 'in_app'`.
  - `offline with a device: push sent and the inbox item carries the log id`: the item's `logId` equals the push log id.
  - `offline in quiet hours: push deferred, item still stored at once`.
  - `markEvent opened marks the matching inbox item read`: after `notify` offline, `markEvent(u,'opened',logId)` makes `list(u).unread === 0`.
  - `push null: only the inbox item is created` (`push === 'none'`).
- [ ] **Step 3: Run them to make sure they fail.**
  - Run: `npx vitest run src/notifications/inbox.service.spec.ts src/notifications/notifications.service.spec.ts`
  - Expected: FAIL.
- [ ] **Step 4: Implement `InboxService` and `notify`.**
  - `notify`:
    1. builds the content with `inAppMessage`
    2. checks `events.isOnline(userId)`. If online, it logs an `in_app` row via `store.insertLog({channel:'in_app', status:'in_app', …})` and sends no push. If offline and `push` is set, it calls `sendToUser(userId, push)`.
    3. adds the inbox item with `groupKey = 'maya-' + type`, `logId` = the push log id or the in-app row id, and `expiresAt = push?.expiresAt ?? expiryFor(type, now)`
  - `markEvent` also calls `inbox.readByLog(userId, logId)` for `'opened'` and `'clicked'`.
  - Inject `EventsService` (global) and `InboxService` into `NotificationsService`.
- [ ] **Step 5: Run the whole notifications folder.**
  - Run: `npx vitest run src/notifications src/realtime`
  - Expected: PASS. The 174 existing tests still pass.
- [ ] **Step 6: Commit.**

```bash
git add maya-backend/src/notifications maya-backend/src/realtime
git commit -m "feat(notifications): in-app items and presence routing (no push while in the app)"
```

### Task 5: Inbox API

**Files:**
- Modify: `maya-backend/src/notifications/notifications.controller.ts`
- Create: `maya-backend/src/notifications/dto/inbox.dto.ts` (`InboxIdParam { @IsUUID() id }`)
- Test: `maya-backend/src/notifications/notifications.controller.spec.ts`

**Interfaces:**
- Consumes: `InboxService` (Task 4).
- Produces (learner JWT via `userFrom(auth)`):
  - `GET v1/notifications/inbox` returns `InboxView`
  - `POST v1/notifications/inbox/:id/read` returns 204
  - `POST v1/notifications/inbox/read-all` returns 204
  - `POST v1/notifications/inbox/:id/dismiss` returns 204, or 400 `{message:'This message cannot be dismissed'}` for urgent and 404 for not found
  - `POST v1/admin/notifications/test` (existing) now calls `notify(userId, {type:'admin_test', ctx:{streak:0,daysAway:0}, push: <its current push>})`, so one call shows the toast in the app or a push when away

- [ ] **Step 1: Write the failing controller tests.**
  - The 401 without auth.
  - `GET` returns the service's view.
  - Dismiss of urgent → `BadRequestException`.
  - A non-UUID id → 400 from the validation pipe.
  - The admin test calls `notify` with type `admin_test`.
- [ ] **Step 2: Run them to make sure they fail.** Expected: FAIL.
- [ ] **Step 3: Implement the four routes.** Keep them thin, as the existing ones are.
- [ ] **Step 4: Run them and make sure they pass. Then commit.**

```bash
git commit -am "feat(notifications): inbox endpoints"
```

### Task 6: Scheduler on `notify`, the weekly report item, and the purge

**Files:**
- Modify: `maya-backend/src/notifications/notification-scheduler.ts`
- Modify: `maya-backend/src/notifications/notification-store.ts`, `notification-store.supabase.ts`, `notification-store.memory.ts` (`xpRows`)
- Test: `maya-backend/src/notifications/notification-scheduler.spec.ts`

**Interfaces:**
- Consumes: `notify` (Task 4), `InboxService.purge` (Task 4), `WeekStats` (Task 2).
- Produces: none new. `RunReport` gains `inApp: number` and `purged: number`.

- [ ] **Step 1: Write the failing tests.**
  - `weekly XP uses the shared XP rules`: seed one 10-minute session, one `xp_events` row of 20 and one passed roadmap level inside the week, plus one `xp_events` row of 50 from 8 days ago. `payload.xp === computeXpByUser(...)` for the week = 10×5 + 20 + the level XP, and the 8-day-old row is not counted.
  - `daily nudge goes through notify and lands in the bell`: after a run at the learner's hour, the inbox has one `daily_reminder` item.
  - `an online learner gets the item but no push`: the stub `isOnline` returns true → `sender.calls.length === 0`, `report.inApp === 1`.
  - `weekly report creates a For-you item with the week's numbers`: at Sunday 18:00, the item has surface `foryou` and payload `{days:3, minutes:15, practisedDays:[…3 dates], from, to}`, and the push is still sent (offline).
  - `the run purges items older than 30 days`.
- [ ] **Step 2: Run them to make sure they fail.**
  - Run: `npx vitest run src/notifications/notification-scheduler.spec.ts`
  - Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Replace both `sendToUser(userId, n)` calls with `notify(userId, {type, ctx, push: n})`.
  - Compute `WeekStats` from the sessions already loaded (`lastSevenDays` plus the practised dates).
  - Call `inbox.purge(now)` once per non-dry run.
  - Weekly XP: add `NotificationStore.xpRows(userIds: string[]): Promise<{ progressRows: XpProgressRow[]; sessionRows: XpSessionRow[]; xpEventRows: XpEventRow[] }>`. It selects the same columns the leaderboard reads (`auth.service.ts` around line 4926), restricted to these learners. Then call `computeXpByUser(rows, weekStartMs).period.get(userId) ?? 0` from `common/xp-calculator.ts`. There is no new XP column: the week's XP is always the same number the leaderboard and level badge use.
- [ ] **Step 4: Run the backend suite.**
  - Run: `cd maya-backend && npx vitest run > /private/tmp/claude-502/s/550451499910/scratchpad/be-test.log 2>&1; tail -5 /private/tmp/claude-502/s/550451499910/scratchpad/be-test.log`
  - Expected: all pass (489 earlier, plus the new ones).
- [ ] **Step 5: Commit.**

```bash
git commit -am "feat(notifications): scheduler sends through notify, weekly For-you item, 30-day purge"
```

### Task 7: Frontend inbox model, store and API

**Files:**
- Create: `maya-frontend/src/services/notifications/inbox-api.ts`
- Create: `maya-frontend/src/services/notifications/inbox-model.ts`
- Create: `maya-frontend/src/services/notifications/inbox-store.ts`
- Modify: `maya-frontend/src/services/realtime/events-client.ts` (`AppEventType` gains `'notification.new' | 'notification.changed'`)
- Modify: `maya-frontend/src/services/realtime/app-events.ts` (forward both events to `InboxStore.apply(e)`; on `resync`, call `InboxStore.load()`)
- Test: `maya-frontend/src/services/notifications/inbox-model.test.ts`
- Test: `maya-frontend/src/services/notifications/inbox-store.test.ts`

**Interfaces:**
- Consumes: the API from Task 5; the `InboxItemDto` shape (Task 4), copied as the `InboxItem` type.
- Produces:

```ts
// inbox-model.ts (pure)
export const STRIP_MAX = 3;
export function isVisible(item: InboxItem, now: Date): boolean;              // not expired
export function stripItems(items: InboxItem[], now: Date): InboxItem[];      // urgent first (priority desc), then foryou unread & not dismissed, priority desc then newest; max 3
export function unreadCount(items: InboxItem[], now: Date): number;
export function bellGroups(items: InboxItem[], now: Date): { label: 'Today' | 'Earlier'; items: InboxItem[] }[]; // Colombo day
export function isCallRoute(pathname: string): boolean;                      // '/call' or '/call/…' or '/onboarding/call'
// inbox-store.ts (useSyncExternalStore pattern, like PremiumStore)
export const InboxStore: {
  getState(): { items: InboxItem[]; loaded: boolean; toastQueue: InboxItem[] };
  subscribe(l: () => void): () => void;
  load(): Promise<void>;
  apply(e: AppEvent): void;                 // notification.new → add (+ toastQueue if surface 'toast'); notification.changed → patch
  read(id: string): Promise<void>;          // optimistic, then API
  readAll(): Promise<void>;
  dismiss(id: string): Promise<void>;       // optimistic; restores on API error
  shiftToast(): InboxItem | undefined;
  clear(): void;                            // on sign-out
};
export function useInbox(): ReturnType<typeof InboxStore.getState>;
/** Which weekly-report item the Your week view shows (null = closed). */
export const YourWeekStore: { getState(): InboxItem | null; subscribe(l: () => void): () => void; open(item: InboxItem): void; close(): void };
/** A request to start or resume practice exactly like the hero's main button; Home consumes it. */
export const PracticeIntent: { request(): void; take(): boolean /* true once per request */; subscribe(l: () => void): () => void };
```

- [ ] **Step 1: Write the failing model tests.**
  - `stripItems puts urgent first and caps at 3`: 1 urgent + 4 foryou → `[urgent, top 2 foryou]`.
  - `stripItems leaves out dismissed, read foryou and expired items`.
  - `unreadCount ignores expired items`.
  - `bellGroups splits on the Colombo day`: an item at 2026-12-12T19:00Z (00:30 on the 13th in Colombo) is "Today" when `now` is 2026-12-13T05:00Z.
  - `isCallRoute`: `'/call'` → true, `'/call/complete'` → true, `'/onboarding/call'` → true, `'/dashboard'` → false.
- [ ] **Step 2: Write the failing store tests.**
  - `YourWeekStore.open then close returns to null`.
  - `PracticeIntent.take is true once after request, then false`.
  - `notification.new for a toast item queues it once`.
  - `notification.changed with ids marks them read`.
  - `dismiss restores the item when the API fails` (mock `inbox-api`).
- [ ] **Step 3: Run them to make sure they fail.**
  - Run: `cd maya-frontend && npx vitest run src/services/notifications/inbox-model.test.ts src/services/notifications/inbox-store.test.ts`
  - Expected: FAIL.
- [ ] **Step 4: Implement the three files.**
  - `inbox-api` uses the same `call()` helper style as `notifications-api.ts`.
  - The store calls `load()` when the learner signs in (subscribe to `OnboardingStore` access-token changes in `useAppEvents`) and `clear()` on sign-out.
- [ ] **Step 5: Run them and make sure they pass. Then run `npx tsc --noEmit`.** Expected: clean.
- [ ] **Step 6: Commit.**

```bash
git commit -am "feat(notifications): inbox store, selectors and live updates on the app side"
```

### Task 8: Bell, notifications sheet (phone) and panel (desktop)

**Files:**
- Create: `maya-frontend/src/components/notifications/inbox/notification-bell.tsx` (36 px round `#F1F5F9` on phone; 40 px `#E6EDFF` on desktop; red badge with `unreadCount`, "9+" above 9; `accessibilityLabel` "Notifications, N unread")
- Create: `maya-frontend/src/components/notifications/inbox/inbox-row.tsx` (Main board row: 44 px tinted icon from the type, title Outfit 600 15, time, body, unread dot, unread background `#F5F8FF`)
- Create: `maya-frontend/src/components/notifications/inbox/notifications-sheet.tsx` (phone bottom sheet, 640 px, radius 28 top)
- Create: `maya-frontend/src/components/notifications/inbox/notifications-panel.tsx` (desktop 400 px popover under the bell)
- Create: `maya-frontend/src/components/notifications/inbox/run-action.ts` (`runInboxAction(item)`: `week` → `YourWeekStore.open(item)`; `premium` → `openPremiumSheet('inbox')`; `hint_packs` → `PremiumStore.open({kind:'hints', source:'inbox'})`; `route` → `router.push(safeAppLink(target) ?? '/dashboard')`; always `InboxStore.read(id)` first)
- Modify: `maya-frontend/src/components/navigation/mobile-top-bar.tsx` (bell left of `UserLevelBadge`, gap 10)
- Modify: `maya-frontend/src/components/navigation/desktop-top-bar.tsx` (bell left of the badge, gap 14)
- Test: `maya-frontend/src/components/notifications/inbox/run-action.test.ts`

**Interfaces:**
- Consumes: `InboxStore`, `useInbox`, `bellGroups`, `unreadCount` (Task 7); `openPremiumSheet`, `PremiumStore` (existing); `safeAppLink` (existing `push-link.ts`).
- Produces: `NotificationBell` props `{ variant: 'phone' | 'desktop' }`; `runInboxAction(item: InboxItem): void`. The `week` action calls `YourWeekStore.open(item)` (Task 7).

- [ ] **Step 1: Write the failing `run-action` tests.** Mock `router`, `PremiumStore` and `InboxStore`.
  - `route with an outside link falls back to /dashboard`: target `'https://x'` → `router.push('/dashboard')`.
  - `premium opens the Premium sheet with source inbox`.
  - `every action marks the item read first`.
- [ ] **Step 2: Run them to make sure they fail.**
  - Run: `npx vitest run src/components/notifications/inbox/run-action.test.ts`
  - Expected: FAIL.
- [ ] **Step 3: Implement the components to match the Main and DesktopInbox boards.**
  - Chrome copy: "Notifications", "Mark all as read", "Today", "Earlier", "Messages stay here for 30 days."
  - Use `fontStyle()` for fonts, never a native `fontWeight` (rule 03).
- [ ] **Step 4: Run the tests and `npx tsc --noEmit`.** Expected: PASS, clean.
- [ ] **Step 5: Check by hand on web.**
  - Run the backend on `.env.localdb` and `npx expo start --web`. Do not use Playwright (rule 06).
  - Create an item with `POST /v1/admin/notifications/test`.
  - Expected:
    - the bell shows 1
    - the sheet (phone width) or panel (≥1024 px) lists it under Today
    - "Mark all as read" clears the badge in a second open tab too
- [ ] **Step 6: Commit.**

```bash
git commit -am "feat(notifications): bell with notifications sheet and desktop panel"
```

### Task 9: Home strip, desktop urgent bar and For-you card, Your week, glass toast

**Files:**
- Create: `maya-frontend/src/components/notifications/inbox/message-strip.tsx` (phone; HomeStack board: 2 peek layers, min height 64, whole strip one `Pressable` running `runInboxAction`, CTA chip, ✕ 32 px only when `surface !== 'urgent'`)
- Create: `maya-frontend/src/components/notifications/inbox/urgent-bar.tsx` (desktop full-width bar under the header; DesktopStrip board; red for type `payment_failed`, orange for `maintenance`, blue for anything else)
- Create: `maya-frontend/src/components/notifications/inbox/for-you-card.tsx` (desktop card beside the hero, the hero's height, ‹ › arrows, dots, 88 px tinted picture, outline CTA)
- Create: `maya-frontend/src/components/notifications/inbox/your-week.tsx` (`YourWeekHost`, which renders when `YourWeekStore` holds an item: a bottom sheet on phone and a 440 px right side panel on desktop; tiles for days, minutes and XP (the XP tile is hidden when 0); Monday–Sunday dots from `payload.practisedDays`; the button reads "Resume Practice" when `ActiveConversationStore` holds a conversation, otherwise "Start Talking" (the hero's own labels). On press it closes the view, calls `PracticeIntent.request()` and `router.navigate('/dashboard')`)
- Create: `maya-frontend/src/components/notifications/inbox/glass-toast-host.tsx` (`usePathname`; when `!isCallRoute(path)`, shows `InboxStore.shiftToast()` for 4000 ms; phone top, inset 12; desktop bottom 28 / right 28, width 380; `AccessibilityInfo.announceForAccessibility(title)`; reduced motion → no slide)
- Modify: `maya-frontend/src/app/(tabs)/dashboard.tsx`
  - Home subscribes to `PracticeIntent`. On focus or on a request, if `PracticeIntent.take()` is true, it calls the existing `handleResumeTalking()`, so the checks (`ensureCanStart`) and the create-session sheet are the hero's own.
  - phone: `<MessageStrip/>` after the greeting, before the hero
  - desktop: `<UrgentBar/>` directly under the top bar, and the hero wrapped in a row with `<ForYouCard/>`. With no For-you items, the card isn't rendered and the hero keeps its full width.
- Modify: `maya-frontend/src/app/_layout.tsx` (mount `<GlassToastHost/>` and `<YourWeekHost/>` once, next to `PlanPopupsHost`)
- Test: `maya-frontend/src/components/notifications/inbox/week-dots.test.ts` (pure helper `weekDots(practisedDays: string[], to: string): {label:'M'|'T'|'W'|'F'|'S'; done:boolean}[]`, exported from `your-week.tsx`'s sibling `week-dots.ts`)

**Interfaces:**
- Consumes: `stripItems`, `isCallRoute`, `InboxStore`, `YourWeekStore` (Task 7); `runInboxAction` (Task 8); `WeekStats` payload (Task 6).
- Produces: `YourWeekHost`, `MessageStrip`, `UrgentBar`, `ForYouCard`, `GlassToastHost`; `weekDots(...)`.

- [ ] **Step 1: Write the failing `weekDots` tests.**
  - `marks the practised days Monday to Sunday of the week ending on 'to'`: `practisedDays ['2026-12-07','2026-12-08','2026-12-10']` with `to '2026-12-13'` → done flags `[true,true,false,true,false,false,false]`.
  - `ignores dates outside the week`.
- [ ] **Step 2: Run them to make sure they fail.**
  - Run: `npx vitest run src/components/notifications/inbox/week-dots.test.ts`
  - Expected: FAIL.
- [ ] **Step 3: Implement `week-dots.ts`, then the five components to the boards.** Breakpoints: phone < 768, desktop ≥ 1024. On tablet (768–1023), use the phone strip.
- [ ] **Step 4: Run the frontend tests and `npx tsc --noEmit`.** Expected: PASS, clean, with no new lint errors in the touched files (`npx eslint <files>`).
- [ ] **Step 5: Check by hand on web.** Use `.env.localdb`, a seeded learner, and `run-at.mjs` for a Sunday 18:00 run.
  - Phone width: the strip shows "Your week with Maya"; tapping opens the Your week sheet with the right dots; its button reads like the hero's and opens the same create-session sheet; ✕ hides the strip.
  - A learner with no practice that week gets no Home card, only the bell item.
  - Desktop: the For-you card sits beside the hero, and "බලන්න" opens the side panel.
  - The admin test item shows as a toast, top on phone and bottom right on desktop. It does not show on `/call` and appears after leaving the call.
- [ ] **Step 6: Commit.**

```bash
git commit -am "feat(notifications): Home strip, desktop urgent bar and For-you card, Your week, glass toast"
```

### Task 10: Gate report and facts

**Files:**
- Create: `docs/gates/notifications-phase-3a.md`
- Modify: `docs/facts.md` (only if a new external fact was used; Part A uses none)

- [ ] **Step 1: Write the gate report.** Cover:
  - what was built, per task
  - the test counts (backend and frontend)
  - the manual checks and their results
  - the deploy order: migration 039 after 035–038, then the backend, then the frontend
  - the rulings (weekly XP from the shared XP calculator, no new column; the weekly card and the app chrome are in English; `pay`/`change_card` actions come in Part B)
- [ ] **Step 2: Run both suites once more and record their last lines in the report.**
  - Run: `cd maya-backend && npx vitest run 2>&1 | tail -3; cd ../maya-frontend && npx vitest run 2>&1 | tail -3 && npx tsc --noEmit`
  - Expected: all pass, and tsc is clean.
- [ ] **Step 3: Commit.**

```bash
git add docs/gates/notifications-phase-3a.md && git commit -m "docs(gates): notifications Phase 3 Part A"
```
