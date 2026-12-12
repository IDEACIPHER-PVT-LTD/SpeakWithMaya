# Notifications Phase 1 (Foundations) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** learners' devices (web, Android, iOS) can be registered for push, preferences and consent are stored, and the backend can send a push safely through one policy gate (quiet hours, caps, holdout, kill switch), with every send logged. No learner-facing screens yet.

**Architecture:**
- A new NestJS `notifications` module owns four tables, a pure policy function, and a sender interface with two implementations: a fake sender (the default) and Firebase Cloud Messaging through `firebase-admin`, used for web, Android and iOS.
- The frontend gets a platform-split `push` service (`*.web.ts` uses the Firebase JS SDK and a service worker; `*.native.ts` uses React Native Firebase) and an API client.
- Screens that ask for permission wait for designs (see "Not in this plan").

**Tech stack:** NestJS 11, Supabase (Postgres), `firebase-admin` (npm latest: 14.6.0), Firebase JS SDK `firebase` (npm latest: 13.5.0), `@react-native-firebase/messaging` 27.2.0 (installed), Expo Router, Vitest 4.

**Spec:** `docs/plans/notifications-retention-plan.md`: sections 4 (permission), 7 (rules) and 8 (how it's built), and Phase 1 in section 9. Also `docs/compliance/compliance-report.md`: offers off by default; consent records.

## Global constraints

- **Defaults:** the fake sender is the default everywhere. Real sending only with `NOTIFICATIONS_SENDER=fcm`. Tests never call Firebase.
- **No database runs:** the local `maya-backend/.env` points at **production**. No task runs SQL or scripts against it. Migrations are files only, applied by hand in the Supabase SQL editor.
- **Secrets stay on the server:** the service-account values come from `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` (with `\n` escaped), and are never logged. The web VAPID key and the `EXPO_PUBLIC_FIREBASE_*` values are public client IDs.
- **Time zone:** quiet hours are 21:00–08:00 **Asia/Colombo**, whatever the server's time zone.
- **Caps** (spec section 7):
  - at most 1 reminder and 1 progress push per day
  - at most 1 offer every 3 days, and 2 per week
  - at most 5 non-transactional pushes per week
  - 5 unopened in a row → halve the frequency; 10 unopened → weekly summary only
  - skip a reminder if the learner practised in the last 2 hours
- **Holdout:** 10% per notification type, decided the same way every time from `user_id + type`. Transactional messages are never held out.
- **Categories:**
  - `transactional`: always allowed, ignores the kill switch and opt-outs
  - `reminders`, `progress`: **on** by default
  - `offers`: **off** by default, and on only with a consent record
- **Logging:** never log tokens, phone numbers or message text. Log ids and outcomes only.
- **Backend tests:** run with `npx vitest run --maxWorkers=2` (the default worker count runs out of memory).
- **Frontend:** shared code never touches the DOM. Web-only code lives in `*.web.ts` files. There is no frontend unit-test runner, so frontend logic stays thin and is checked with `npx tsc --noEmit` and `npx expo lint`.
- **Design rule:** no new visible screens or copy without designs in `design/inbox/`.

## Review focus

1. **Shared browser:** learner A registers a browser token, then learner B logs in on the same browser. The token must move to B, so A never gets B's pushes. (Task 4: `registerDevice` re-assigns an existing token.)
2. **Quiet hours across midnight:** 20:59 Colombo is allowed; 21:00 and 07:59 are blocked; 08:00 is allowed, even when the server clock is in UTC. (Task 3 tests.)
3. **Dead tokens:** FCM says a token is unregistered. Remove that token, keep sending to the learner's other devices, and log each device's result separately. (Task 4 tests.)
4. **Kill switch on:** non-transactional sends are skipped and logged as `skipped:kill_switch`, but transactional ones still go out. (Task 3 tests.)
5. **Push not possible:** web push denied, or iPhone Safari not added to the Home Screen. `enablePush()` returns `'denied'` or `'unsupported'` and never throws or crashes the page. (Task 6; manual check in Task 7.)

---

### Task 1: Verify external facts

**Files:**
- Modify: `docs/facts.md` (add a "Push notifications (verified 2026-12-xx)" table, with source URLs)

Check against official docs, record, and **stop and report if anything contradicts Tasks 4–6**:
- [ ] `firebase-admin` 14.x: the `getMessaging().sendEachForMulticast` / `send` signatures; the error codes for dead tokens (expected: `messaging/registration-token-not-registered`, `messaging/invalid-registration-token`); the `webpush.fcmOptions.link` and `apns` payload fields.
- [ ] Firebase JS SDK 13.x web messaging:
    - `getToken(messaging, { vapidKey, serviceWorkerRegistration })`
    - `isSupported()`
    - the supported way to load Firebase inside `public/firebase-messaging-sw.js` (`importScripts` of the compat build, and its exact URL and version)
    - `onBackgroundMessage`
- [ ] iOS web push: needs iOS 16.4+ and the app added to the Home Screen (standalone), and the permission prompt must come from a user tap.
- [ ] `@react-native-firebase/messaging` 27.2.0:
    - `requestPermission`, `getToken`, `onMessage`, `onNotificationOpenedApp`, `getInitialNotification`
    - Android 13+: `PermissionsAndroid.request(POST_NOTIFICATIONS)` is needed
- [ ] `maya-frontend/web-server/server.js`: confirm it serves `/firebase-messaging-sw.js` and `/manifest.json` from `dist/` at the site root, with `Cache-Control: no-cache` for the service worker.
- [ ] Commit: `git commit -m "docs(facts): verify push notification APIs"`

### Task 2: Database migration

**Files:**
- Create: `maya-backend/src/database/033_notifications.sql` (safe to re-run; header comment in the same style as 032)

Tables (all with `ON DELETE CASCADE` from `public.profiles(id)`; RLS enabled; no policies, so only the service role can access them):
- `notification_devices`:
    - `id uuid pk default gen_random_uuid()`, `user_id uuid not null`
    - `platform text check (platform in ('web','android','ios'))`
    - `token text not null unique`
    - `created_at`, `last_seen_at timestamptz default now()`
    - index on `user_id`
- `notification_preferences`:
    - `user_id uuid pk`
    - `reminders bool default true`, `progress bool default true`, `offers bool default false`
    - `reminder_hour smallint null check (between 0 and 23)`
    - `offers_consent_at timestamptz null`, `offers_consent_source text null`
    - `updated_at`
- `notification_log`:
    - `id uuid pk`, `user_id uuid not null`, `type text not null`
    - `category text check (category in ('transactional','reminders','progress','offers'))`
    - `channel text check (channel in ('push','sms','in_app'))`
    - `status text not null`: `sent`, `failed`, or `skipped:<reason>`
    - `device_count int default 0`, `holdout bool default false`
    - `sent_at timestamptz default now()`, `opened_at`, `clicked_at`, `converted_at` (all null)
    - index on `(user_id, sent_at desc)` and `(user_id, type, sent_at desc)`
- `notification_settings`: one row, `id text pk = 'global'`, `kill_switch bool default false`, `updated_at`, `updated_by text`. Seed the row with `ON CONFLICT DO NOTHING`.

- [ ] Write the file; the header lists the deploy order: "Run in the Supabase SQL editor before deploying the backend".
- [ ] Commit: `git commit -m "feat(notifications): add 033 notifications tables"`

### Task 3: Policy (pure, fully tested)

**Files:**
- Create: `maya-backend/src/notifications/notification-policy.ts`
- Test: `maya-backend/src/notifications/notification-policy.spec.ts`

**Interfaces (produces):**
```ts
export type Category = 'transactional' | 'reminders' | 'progress' | 'offers';
export interface Prefs { reminders: boolean; progress: boolean; offers: boolean; offersConsentAt: string | null }
export interface LogEntry { type: string; category: Category; status: string; sentAt: Date; openedAt: Date | null }
export interface PolicyInput {
  now: Date; userId: string; type: string; category: Category;
  cooldownHours: number;           // per type; 0 = none
  prefs: Prefs; killSwitch: boolean;
  recent: LogEntry[];              // this user's log, last 14 days, newest first
  lastPracticeAt: Date | null;
}
export type Decision = { send: true; holdout: false } | { send: false; reason: string; holdout: boolean };
export function isQuietHours(now: Date): boolean;               // 21:00–08:00 Asia/Colombo
export function inHoldout(userId: string, type: string): boolean; // stable 10%
export function decide(input: PolicyInput): Decision;
```

Order of checks in `decide`:
1. **Transactional:** always `{send:true}`.
2. **Kill switch on:** `kill_switch`.
3. **Category turned off**, or offers without `offersConsentAt`: `opted_out`.
4. **Quiet hours:** `quiet_hours`.
5. **Holdout:** `holdout`, with `holdout:true`.
6. **Cool-down** (same type sent within `cooldownHours`): `cooldown`.
7. **Caps:** `daily_cap` (1 per category per Colombo day, counting reminders and progress separately); `offer_cap` (an offer within the last 3 days, or 2 in the last 7); `weekly_cap` (5 non-transactional `sent` in the last 7 days).
8. **Back-off:**
    - 10+ unopened sends in a row: only type `weekly_summary` may go → `backoff`.
    - 5–9 unopened in a row: allowed only if no non-transactional send in the last 48 h → `backoff`.
9. **Reminder while active:** a reminder within 2 h of `lastPracticeAt` → `recently_active`.

`inHoldout`: SHA-256 of `` `${userId}:${type}` ``; the first 4 bytes as an unsigned integer, mod 100, less than 10.

- [ ] **Step 1: Write the failing tests.** One `it` per rule above, plus:
    - `isQuietHours` at `2026-12-12T15:29:00Z` (20:59 Colombo) → `false`; `15:30Z` (21:00) → `true`; `02:29Z` (07:59) → `true`; `02:30Z` (08:00) → `false`
    - kill switch on, `transactional` → `send:true`
    - `inHoldout('u1','b2')` returns the same value 3 times in a row
    - over 10,000 random ids, the holdout share is between 8% and 12%
- [ ] **Step 2:** `cd maya-backend && npx vitest run src/notifications/notification-policy.spec.ts`: expect FAIL (module not found).
- [ ] **Step 3:** Implement the signatures above. For the Colombo hour, use `Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Colombo',hour:'2-digit',hourCycle:'h23'})`, with no extra library.
- [ ] **Step 4:** Run again: expect PASS.
- [ ] **Step 5:** Commit: `git commit -m "feat(notifications): send policy (quiet hours, caps, holdout, back-off)"`

### Task 4: Senders and the notifications service

**Files:**
- Create: `maya-backend/src/notifications/senders/push-sender.ts` (the interface), `fake-push.sender.ts`, `fcm-push.sender.ts`
- Create: `maya-backend/src/notifications/notifications.service.ts`
- Test: `maya-backend/src/notifications/notifications.service.spec.ts`, `maya-backend/src/notifications/senders/fcm-push.sender.spec.ts`
- Modify: `maya-backend/package.json` (`npm i firebase-admin@^14`)

**Interfaces:**
- Consumes: `decide`, `Category`, `Prefs`, `LogEntry` from Task 3.
- Produces:
```ts
export interface PushMessage { title: string; body: string; link: string /* app path, e.g. "/dashboard" */; data?: Record<string, string> }
export interface DeviceResult { token: string; ok: boolean; dead: boolean }
export interface PushSender { send(tokens: string[], msg: PushMessage): Promise<DeviceResult[]> }
export const PUSH_SENDER = Symbol('PUSH_SENDER');

// NotificationsService
registerDevice(userId: string, platform: 'web'|'android'|'ios', token: string): Promise<void>;
unregisterDevice(userId: string, token: string): Promise<void>;
getPreferences(userId: string): Promise<Prefs & { reminderHour: number | null }>;
updatePreferences(userId: string, patch: Partial<{ reminders: boolean; progress: boolean; offers: boolean; reminderHour: number | null }>, source: string): Promise<Prefs & { reminderHour: number | null }>;
markEvent(userId: string, logId: string, event: 'opened' | 'clicked'): Promise<void>;
setKillSwitch(on: boolean, by: string): Promise<void>;
sendToUser(userId: string, n: { type: string; category: Category; cooldownHours: number; message: PushMessage }): Promise<{ logId: string; status: string }>;
```

Rules:
- `registerDevice` upserts on `token`. It sets `user_id`, `platform` and `last_seen_at`, so a token used by another account moves to this user (Review focus 1).
- `unregisterDevice` deletes only the caller's own rows.
- `updatePreferences`:
    - turning `offers` on sets `offers_consent_at = now()` and `offers_consent_source = source`
    - turning it off keeps the consent history but sets `offers = false`
    - a missing row means the defaults (reminders on, progress on, offers off)
- `sendToUser`:
    1. load prefs, kill switch, the last 14 days of the log, `lastPracticeAt` (latest `sessions.started_at` for the user) and the devices
    2. run `decide`
    3. **no devices** → log `skipped:no_device`
    4. send to all tokens, and delete the dead ones
    5. log `sent` if any device succeeded, otherwise `failed`; also log every skip
    6. return the log id
- `fcm-push.sender.ts`:
    - uses `firebase-admin` `sendEachForMulticast` with `notification {title, body}`
    - `data: { link, logId, ...data }`
    - `webpush.fcmOptions.link = 'https://app.speakwithmaya.com' + link`
    - initialises the app once from the three env vars
    - treats the error codes recorded in Task 1 as `dead:true`
- The fake sender records the calls in memory and returns `ok:true`.
- Choosing the sender: a provider factory in Task 5 reads `NOTIFICATIONS_SENDER` and returns `FcmPushSender` only for `fcm`, otherwise `FakePushSender`.

- [ ] **Step 1: Write the failing tests**, with a mocked Supabase client in the style of the existing `*.spec.ts` files:
    - `registerDevice` re-assigns an existing token to the new user
    - `sendToUser` with 2 devices, one dead: the dead token is deleted, the log says `sent` with `device_count` 1
    - all devices fail: log `failed`
    - policy skip: no sender call, log `skipped:quiet_hours`
    - no devices: `skipped:no_device`
    - turning offers on records `offers_consent_at`
    - `markEvent` updates `opened_at` only for the caller's own log id
    - `fcm-push.sender.spec.ts`: mocked `firebase-admin`; dead-token codes map to `dead:true`, other errors map to `dead:false`
- [ ] **Step 2:** Run `npx vitest run src/notifications`: expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run again: expect PASS.
- [ ] **Step 5:** Commit: `git commit -m "feat(notifications): FCM and fake senders, notifications service"`

### Task 5: Module, endpoints and DTOs

**Files:**
- Create: `maya-backend/src/notifications/notifications.controller.ts`, `notifications.module.ts`, `dto/notifications.dto.ts`
- Modify: `maya-backend/src/app.module.ts` (import `NotificationsModule`)
- Test: `maya-backend/src/notifications/notifications.controller.spec.ts`

Endpoints:
- Learner endpoints (`@Controller('v1')`), using the same `userFrom(authHeader)` → `authService.validateAuthToken` pattern as `payments/billing.controller.ts`:
    - `POST /v1/notifications/devices`, body `{ token: string (1..4096), platform: 'web'|'android'|'ios' }` → `204`
    - `DELETE /v1/notifications/devices`, body `{ token }` → `204`
    - `GET /v1/notifications/preferences` → prefs
    - `PUT /v1/notifications/preferences`, body `{ reminders?, progress?, offers?, reminderHour?: 0..23|null, source?: string (max 40, default 'settings') }`
    - `POST /v1/notifications/events`, body `{ logId: uuid, event: 'opened'|'clicked' }` → `204`
- Admin endpoints (`@UseGuards(AdminGuard)`):
    - `POST /v1/admin/notifications/test`, body `{ userId: uuid, title (1..80), body (1..200), link (starts with '/') }`: calls `sendToUser` with category `transactional`, so test sends ignore caps
    - `PUT /v1/admin/notifications/kill-switch`, body `{ on: boolean }`

All DTOs use `class-validator`, and the endpoints use `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.

- [ ] **Step 1: Write the failing tests:**
    - no `Authorization` header → 401
    - `platform: 'windows'` → 400
    - unknown field → 400
    - a valid register request calls `registerDevice(userIdFromToken, …)`
    - the admin test endpoint without an admin token → 403 (or what `AdminGuard` returns today)
- [ ] **Step 2:** Run: expect FAIL.
- [ ] **Step 3:** Implement. The module provides `PUSH_SENDER` through the env factory from Task 4.
- [ ] **Step 4:** Run `npx vitest run --maxWorkers=2` (the whole suite) and `npx tsc --noEmit`: expect PASS, and no new type errors.
- [ ] **Step 5:** Commit: `git commit -m "feat(notifications): device, preference, event and admin endpoints"`

### Task 6: Frontend push service (web and native, no UI)

**Files:**
- Create: `maya-frontend/src/services/notifications/notifications-api.ts` (fetch client, `Bearer` token from `OnboardingStore.getState().accessToken`, like `billing-api.ts`)
- Create: `maya-frontend/src/services/notifications/push.ts` (types and re-export), `push.web.ts`, `push.native.ts`
- Create: `maya-frontend/public/firebase-messaging-sw.js`, `maya-frontend/public/manifest.json`
- Modify: `maya-frontend/src/app/+html.tsx` (add `<link rel="manifest" href="/manifest.json">`)
- Modify: `maya-frontend/src/services/auth/auth-service.ts` (`logout()` calls `unregisterCurrentDevice()` first; errors are ignored)
- Modify: `maya-frontend/src/app/_layout.tsx` (once logged in, call `syncPushToken()`; it only refreshes a token where permission was already given)
- Modify: `maya-frontend/package.json` (`npx expo install firebase`)

**Interfaces (produces), the same in both platform files:**
```ts
export type PushPermission = 'granted' | 'denied' | 'default' | 'unsupported';
export function getPushPermission(): Promise<PushPermission>;
export function enablePush(): Promise<PushPermission>;      // asks the OS/browser, then registers the token; never throws
export function syncPushToken(): Promise<void>;            // re-registers only if already 'granted'
export function unregisterCurrentDevice(): Promise<void>;
export function addNotificationOpenListener(cb: (link: string, logId?: string) => void): () => void;
```

Rules:
- **Web:**
    - `isSupported()` false, or iOS not in standalone mode → `'unsupported'`
    - the service worker is registered at `/firebase-messaging-sw.js`
    - the VAPID key comes from `EXPO_PUBLIC_FIREBASE_VAPID_KEY`
    - the Firebase config comes from the `EXPO_PUBLIC_FIREBASE_*` values (the service worker gets the public config hard-coded, since it can't read env)
- **Native:**
    - Android 13+ asks for `POST_NOTIFICATIONS` first; iOS uses `messaging().requestPermission()`
    - the token comes from `messaging().getToken()`
- **Taps:** when a notification is tapped, report `opened` with its `logId`, then `router.push(link)`, accepting only app paths that start with `/`.
- **Testing hook:** no screen calls `enablePush()` yet. In development builds only (`__DEV__`), attach `globalThis.__mayaPush = { enablePush, getPushPermission }` so it can be tested by hand.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `cd maya-frontend && npx tsc --noEmit`: expect no errors.
- [ ] **Step 3:** `npx expo lint src/services/notifications`: expect 0 errors.
- [ ] **Step 4:** `npx expo export -p web`: expect `dist/firebase-messaging-sw.js` and `dist/manifest.json` to exist.
- [ ] **Step 5:** Commit: `git commit -m "feat(notifications): web and native push registration service"`

### Task 7: End-to-end check and gate report

**Files:**
- Create: `docs/gates/notifications-phase-1.md` (same format as `docs/gates/premium-plan-backend.md`: Done, Verification, Deploy order, Known limits)

- [ ] **Step 1:** The whole backend suite (`npx vitest run --maxWorkers=2`) and `npx tsc --noEmit` in both apps; record the counts.
- [ ] **Step 2: Manual script** in the gate report, marked **not run** unless it was actually run:
    1. run 033 on a **non-production** database
    2. start the backend with `NOTIFICATIONS_SENDER=fcm`
    3. in a desktop Chrome dev build, run `__mayaPush.enablePush()` → `'granted'`, and see a row in `notification_devices`
    4. call the admin test endpoint → the notification appears, whether the tab is open, in the background or closed
    5. tap it → the app opens at the link, and `opened_at` is set
    6. repeat on an Android dev build and an iPhone dev build
    7. block notifications in the browser → `enablePush()` returns `'denied'` and the page doesn't crash
- [ ] **Step 3:** Commit: `git commit -m "docs(gates): notifications phase 1 gate report"`. **Stop and wait for approval** before Phase 2.

---

## Not in this plan (waiting for designs in `design/inbox/`)

- Soft-ask prompt (after the first call, at a 3-day streak, or when the daily goal is set), which will call `enablePush()`
- iPhone "Add to Home Screen" guide
- Notifications settings screen (on/off per category, reminder time), which will use the preferences endpoints, and where the offers consent wording is shown
- PDPA consent screen and privacy links (separate plan)
- The actual notification rules (B1, B2, D1, C1, E1) and the scheduler: Phase 2
