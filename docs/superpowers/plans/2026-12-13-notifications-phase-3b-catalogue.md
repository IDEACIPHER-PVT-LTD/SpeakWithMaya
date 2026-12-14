# Notifications Phase 3 Part B: the rest of the catalogue

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every non-email row of the 31-row catalogue (canvas board "Catalogue") fires from its real event, reaches the learner by push or in-app as Part A routes it, and opens the right screen.

**Architecture:** One text table (`catalogue.ts`) gives every new type its push text, in-app content, category and expiry. A new `NotificationTriggers` service turns domain events (call finished, level completed, hint used, payment result, admin action) into `NotificationsService.notify` calls with a dedupe key, so each message happens once. Domain services call it fire-and-forget through `@Optional()` injection, so they keep working (and their tests keep passing) without it. Time-based rows go into the existing scheduler. The app gains the `pay` and `change_card` actions.

**Tech stack:** NestJS 11, Supabase, vitest (backend); Expo Router, vitest (frontend).

**Spec:** `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part B). Copy: canvas boards `Catalogue`, `PushStart`, `PushHabit`, `PushProgress`, `PushBilling`, `PushProduct`, `HomeStack`, `LiveToast`, the bell rows and the Home cards.

## Global constraints

- Part A routing stays: online → in-app only; offline → push if policy allows; an inbox item in every case unless the row says "push only".
- Push text: the Sinhala-English mix from the canvas push boards, one text per type (no `en` variant needed for new types; `languageOf` English learners get the same text until English push copy is supplied).
- In-app text: Sinhala, taken from the push text where the type has one. In-app-only rows use the English canvas draft until Sinhala arrives; `catalogue.spec.ts` lists those keys (spec: "a test lists every missing key").
- Billing (`transactional`) is never capped and cannot be turned off; it ignores the kill switch.
- Upgrade nudges: Starter only, never to Premium, cancelled the moment a learner becomes Premium, 1 per 3 days and 2 a week, not on a practice-reminder day, 3 dismissals in a row → 14 days off (policy already enforces the offer rules).
- No price typed into any text: prices come from `PlanCatalogService.getPremiumConfig()` at render time.
- Never "Google" or "Gemini"; never "Starter is free".
- Emails (welcome, first-call 24 h email, cancelled, a week away email, something new, receipts) are Part C. Rows that are email-only are not built here.

## Review focus

1. A trigger that runs twice (HTTP finish plus socket auto-finalize; PayHere webhook retries) must not make two messages: every trigger has a dedupe key.
2. A trigger failure must never break the call finish, the hint, or the payment webhook: every hook is fire-and-forget with its own catch.
3. A learner who becomes Premium must lose every waiting upgrade item at once.
4. Payment failed must leave Home when the next payment succeeds (resolve), and must not be dismissible.
5. A toast must never show during a live call (Part A's host already holds it; the triggers must not bypass the host).

---

### Task 1: Catalogue texts and action kinds

**Files:** Create `maya-backend/src/notifications/catalogue.ts`, `catalogue.spec.ts`. Modify `in-app-messages.ts` (InAppType union and dispatch), `inbox-store.ts` (`InboxActionKind` adds `'pay' | 'change_card'`), `messages.ts` (`expiryFor` cases).

**Interfaces — produces:**
- `export type CatalogueType` = `'first_call_done' | 'daily_goal_done' | 'streak_milestone' | 'xp_level_up' | 'level_complete' | 'level2_preview' | 'hints_low' | 'out_of_hints' | 'welcome_premium' | 'payment_failed' | 'back_on_starter' | 'premium_ending' | 'intro_ending' | 'first_call_nudge' | 'day2_nudge' | 'day3_nudge' | 'minutes_back' | 'week_away' | 'new_conversations' | 'maintenance' | 'upgrade_minutes' | 'upgrade_intro'`.
- `export interface CatalogueCtx { streak?: number; level?: number; nextLevelTitle?: string; hintsLeft?: number; date?: string; price?: string; introPrice?: string; title?: string; body?: string; endsAt?: string }`.
- `catalogueEntry(type, ctx): { category: Category; push: PushMessage | null; inApp: InAppContent | null; cooldownHours: number }`.
- `InAppType` = Part A types ∪ `CatalogueType`; `inAppMessage` delegates new types to the catalogue.

**Surfaces, actions and priorities (rulings, from the Catalogue "Where" and "Tap opens" columns):**

| type | category | push | in-app surface | action | priority |
|---|---|---|---|---|---|
| first_call_done | progress | none | toast | route /history | 0 |
| daily_goal_done | progress | none | toast | none | 0 |
| streak_milestone | progress | yes | toast | route /dashboard | 0 |
| xp_level_up | progress | none | toast | route /dashboard | 0 |
| level_complete | progress | yes | toast | route /roadmap | 0 |
| level2_preview | offers | yes | foryou | premium | 20 |
| hints_low | transactional | none | foryou | hint_packs | 20 |
| out_of_hints | offers | none | bell | hint_packs | 0 |
| welcome_premium | transactional | none | foryou | route /account | 40 |
| payment_failed | transactional | yes | urgent | pay (secondary change_card) | 100 |
| back_on_starter | transactional | none | foryou | premium | 20 |
| premium_ending | transactional | yes | bell | premium | 0 |
| intro_ending | transactional | yes | bell | route /account | 0 |
| first_call_nudge, day2_nudge, day3_nudge | reminders | yes | bell | route /dashboard | 0 |
| minutes_back | reminders | yes | bell | route /dashboard | 0 |
| week_away | reminders | yes | bell | route /dashboard | 0 |
| new_conversations | progress | yes | foryou | route /roleplays | 10 |
| maintenance | transactional | yes | urgent | none | 90 |
| upgrade_minutes, upgrade_intro | offers | yes | bell | premium | 0 |

Toasts also land in the bell (Part A behaviour). `payment_failed` payload carries `{ secondary: { kind: 'change_card', label: 'Change card' } }`.

- [ ] Step 1: write `catalogue.spec.ts`: every type returns an entry; push texts equal the canvas strings (e.g. `streak_milestone` with streak 7 → title `දවස් 7ක streak එකක්! 🔥`); no text contains `Google`, `Gemini`, `free`, `LKR` or a digit-price pattern unless it came from `ctx.price`/`ctx.introPrice`; `payment_failed` is `urgent`, priority 100, action `pay`; `ENGLISH_DRAFT_KEYS` equals the in-app-only types.
- [ ] Step 2: run, expect FAIL (module missing).
- [ ] Step 3: implement `catalogue.ts`; wire `inAppMessage` and `expiryFor` (toasts and milestones: 1 day; nudges: next Colombo midnight; payment_failed, maintenance: no expiry — resolved instead; offers: 3 days; welcome_premium/back_on_starter/hints_low: 7 days).
- [ ] Step 4: run backend suite, expect PASS. Commit `feat(notifications): catalogue texts for Part B`.

### Task 2: NotificationTriggers and call-end messages

**Files:** Create `notification-triggers.ts`, `notification-triggers.spec.ts`. Modify `notifications.module.ts` (provide + export), `notification-store.ts` (+ memory, supabase): `xpTotal(userId): Promise<number>` (all-time XP by the shared calculator, via `xpRows([u], epoch)`), `firstSessionAt` not needed (sessions list covers it). Modify `sessions/sessions.module.ts` (import NotificationsModule), `sessions.service.ts` (inject `@Optional() triggers`, call `void this.triggers?.callFinished(userId, { xpBefore })` next to the `stats.changed` notify).

**Interfaces — produces:** `NotificationTriggers.callFinished(userId: string): Promise<void>`; `notifyCatalogue(userId, type, ctx, dedupeKey): Promise<void>` (private helper that builds the push `OutgoingNotification` and calls `notify`).

**Rules:**
- first_call_done: the learner's practice sessions (≥ 60 s, all time) number exactly 1. Dedupe `first_call_done`.
- daily_goal_done: today's minutes ≥ `daily_goal_minutes` (default 5). Dedupe `daily_goal_done:<today>`.
- streak_milestone: streak including today ∈ {3, 7, 14, 30, 50, 100}. Dedupe `streak_milestone:<n>:<today>`.
- xp_level_up: `levelForXp(total)` > `levelForXp(total − xp of this call)`; ruling: computed as current level vs the highest level already announced, stored as dedupe `xp_level_up:<level>`, so it fires once per level.
- At most one toast per call: priority streak_milestone > xp_level_up > first_call_done > daily_goal_done; the others go to the bell only (surface override `bell`). Ruling: four toasts after one call would stack; the toast host shows one at a time anyway.

- [ ] Steps: tests first for each rule with the memory store (one session → first_call_done; second call same day → none; 3-day streak → milestone 3; goal reached twice → one item); RED; implement; GREEN; full suite; commit `feat(notifications): call-end messages`.

### Task 3: Roadmap level complete and Level 2 preview

**Files:** Modify `roadmap/roadmap.module.ts`, `roadmap.service.ts` (after a successful `user_roadmap_progress` upsert that turns a level `completed`/`is_passed` for the first time, `void this.triggers?.levelCompleted(userId, levelNumber, nextLevelTitle)`); `notification-triggers.ts`.

**Rules:** level_complete, dedupe `level_complete:<levelNumber>`, push text `Level {n} ඉවරයි! 🎉` / `නියම වැඩක්! දැන් Level {n+1} open, {nextTitle} ගැන කතා කරමු.`. When `levelNumber === 1` and the learner is Starter: also `level2_preview` (offers), dedupe `level2_preview`.

- [ ] Steps: trigger tests (level 1 Starter → both; level 1 Premium → only level_complete; repeat → nothing new); RED; implement; GREEN; commit.

### Task 4: Hints low and out of hints

**Files:** `sessions.service.ts` (`useHint`: after a successful spend, `void this.triggers?.hintSpent(userId, remaining, inCall)`); `notification-triggers.ts`.

**Rules:** remaining = hints_balance + addon_hints_balance after the spend. remaining ≤ 5 and > 0 → hints_low, dedupe `hints_low:<colombo week>` (ruling: once a week, so a learner at 5, 4, 3 is told once). remaining = 0 → out_of_hints (Starter only), dedupe `out_of_hints:<today>`.

- [ ] Steps: tests; RED; implement; GREEN; commit.

### Task 5: Payment messages

**Files:** `payments/payhere.module.ts`, `payhere.service.ts`, `subscription-reconciliation.service.ts`; `notification-triggers.ts`; `inbox.service.ts` already has `resolve(userId, groupKey)`.

**Rules:**
- welcome_premium: first successful Premium payment (no earlier successful Premium order). Dedupe `welcome_premium`.
- payment_failed: a Premium charge fails (webhook −1/−2/−3 for a subscription, renewal or retry failure in reconciliation). Group key `maya-payment_failed`; dedupe `payment_failed:<subscription id>:<colombo date>`; push only once per failure episode (dedupe on the push side `payment_failed:<subscription id>`, released on success).
- On a successful Premium payment: `inbox.resolve(userId, 'maya-payment_failed')` and cancel waiting offers: `inbox.resolve(userId, 'maya-upgrade_minutes' | 'maya-upgrade_intro' | 'maya-level2_preview' | 'maya-back_on_starter' | 'maya-out_of_hints')`.
- back_on_starter: when reconciliation or trial expiry moves a paid learner to `starter`. Dedupe `back_on_starter:<colombo date>`.
- premium_ending (scheduler, Task 7): cancelled Premium whose period ends in 2 days. intro_ending (scheduler): the first full-price charge is 5 days away.

- [ ] Steps: trigger tests (fail → urgent item + push; second fail same day → none; success → urgent resolved and offers resolved; first success → welcome); hook tests where the service spec already builds the service; RED; implement; GREEN; commit.

### Task 6: Admin: maintenance notice and new conversations

**Files:** `notifications.controller.ts` (`POST /v1/admin/notifications/maintenance` `{ title, body, startsAt, endsAt }`; `POST /v1/admin/notifications/announce` `{ title, body }`), DTOs with class-validator; `notification-triggers.ts`; frontend `app/admin/maintenance.tsx` (a "Tell learners" form: title, message, start, end; send button with confirm) and the existing admin notifications section for announce.

**Rules:** maintenance → urgent item for learners active today (sessions since Colombo midnight) with `expires_at = endsAt`, plus push. announce → foryou item for learners active in 14 days, push to the same. Dedupe `maintenance:<startsAt>` and `announce:<sha1(title)>`. Admin texts are typed by the admin; nothing invented.

- [ ] Steps: controller and trigger tests (auth guard, validation, audience, dedupe); RED; implement; GREEN; commit.

### Task 7: Scheduler rows

**Files:** `notification-scheduler.ts` (+ spec), `notification-store.ts` (+ memory, supabase): `signups(since): Promise<{ userId: string; createdAt: Date }[]>`, `planRows(userIds): Promise<Map<string, { tier: string; status: string; periodEnd: Date | null; introUntil: Date | null; cancelled: boolean }>>`.

**Rules (Asia/Colombo):**
- first_call_nudge: 2 h to 3 h after sign-up, no session yet. Dedupe `first_call_nudge`.
- day2_nudge: day 2 after sign-up (calendar), no session today, at the learner's hour. Dedupe `day2_nudge`.
- day3_nudge: day 3, fewer than 2 sessions in total, at the learner's hour. Dedupe `day3_nudge`.
- minutes_back: 08:00, Starter, yesterday's minutes ≥ the Starter daily allowance. Dedupe `minutes_back:<today>`.
- week_away: at the learner's hour, exactly 7 days since last practice. Dedupe `week_away:<last practice day>`.
- premium_ending: 10:00, cancelled Premium with period end in 2 days. Dedupe `premium_ending:<period end>`.
- intro_ending: 10:00, intro period ends in 5 days and renewal is on. Dedupe `intro_ending:<intro end>`.
- These replace none of the Phase 2 nudges; the day's single-nudge rule still applies (one reminder-category push a day: the onboarding nudges take the place of daily_reminder on their day).

- [ ] Steps: scheduler tests per row with a fixed clock; RED; implement; GREEN; commit.

### Task 8: Upgrade nudges

**Files:** `notification-scheduler.ts`; `notifications.controller.ts` (`POST /v1/notifications/offer-viewed`, learner auth, records an `offer_viewed` log row, channel in_app, dedupe `offer_viewed:<today>`); frontend `premium-store.ts` calls it when the Premium sheet opens on the intro offer.

**Rules:** upgrade_minutes: Starter, used all minutes on 3 of the last 5 days, at the learner's hour. upgrade_intro: Starter, an `offer_viewed` row 3 days ago and no purchase since. Both go through `notify` with category `offers`, so policy caps, consent and the 3-dismissal back-off apply.

- [ ] Steps: tests; RED; implement; GREEN; commit.

### Task 9: App: pay and change card, secondary button

**Files:** `maya-frontend/src/components/notifications/inbox/run-action.ts` (+ test), `urgent-bar.tsx`, `message-strip.tsx`, `inbox-visuals.ts` (icons for new types).

**Rules:** `pay` → `paymentApi.retryMySubscription()`; success → alert "Payment successful" and refresh stats; failure → alert and `router.push('/(tabs)/account')`. `change_card` → `router.push('/(tabs)/account')`. The urgent bar shows the secondary button when `payload.secondary` is set. Ruling: these reuse the existing past-due flows on Home and Account, so the app has one way to pay.

- [ ] Steps: run-action tests (pay calls the API; change_card routes); RED; implement; GREEN; tsc, lint, vitest; commit.

### Task 10: Gate report

Write `docs/gates/notifications-phase-3b.md`: what was built, rulings, missing Sinhala keys, deploy order (migrations, if any), how to try each message locally without real pushes (`NOTIFICATIONS_SENDER` must not be `fcm` for the demo).
