# Notifications Phase 2: align with the approved behaviour doc

**Date:** 2026-12-13
**Spec it follows:** Claude Doc "How Maya's notifications behave: push, in-app and email"
(https://claude.ai/artifact/1D5F3xDzGoxMHYg3drgkQG), approved by Tharindu on 2026-12-13.
**Branch:** `feat/notifications-foundations` (Phase 2 is built and approved; this changes its behaviour).

## Why

Phase 2 was built from the earlier plan. The team has since approved the behaviour doc, so the five
Phase 2 notifications must behave as that doc says before anything goes live. Phase 3 (email, inbox,
the rest of the catalogue) comes after this.

## Decisions already made

- Sinhala and English at launch; **Sinhala is the default**. Sinhala is written in a casual spoken tone
  (the way people talk, English words like "practice" and "chat" kept), not formal written Sinhala.
- Reminder time: the learner's usual practice hour by default; a time the learner picked in settings wins.
- Billing messages go out any time, with no limits (already true: category `transactional`).
- No AI-written lines (no Gemma); templates only.

## Goals

1. **Language.** Each of the five messages has an English and a Sinhala version. The language comes from
   `profiles.native_language` (defaults to `sinhala`): `sinhala` or missing → Sinhala; `english` and
   `tamil` → English (Tamil comes later).
2. **Daily nudge timing.**
   - Streak at risk (streak ≥ 2, not practised today) goes out at **20:00** Colombo for everyone.
   - Daily reminder and 3-day win-back go out at the learner's **reminder hour**:
     the hour they picked in settings (8–20) if set; otherwise their **usual practice hour** = the median
     start hour (Colombo) of their last 10 practice sessions (≥ 60 s); no sessions → 18:00.
     The usual hour is clamped into 8–20 (earlier → 8, later → 20) so it never falls in quiet hours.
   - Still one daily nudge per learner per day: a learner with a streak of 2+ gets the 20:00 streak
     message and no reminder that day.
3. **Quiet hours hold, they don't skip.** A non-billing message due between 21:00 and 08:00 waits and is
   sent at 08:00, unless it has expired by then, in which case it is dropped. (With goal 2 the scheduled
   messages never fall in quiet hours; this matters for messages triggered at other times, and is the
   rule the doc sets.)
4. **Expiry and replacing on the device.** Every push carries a time-to-live and a per-type tag:
   - expiry per type: daily reminder, streak at risk → midnight Colombo the same day; 3-day win-back →
     2 days; weekly summary → 7 days; admin test → 1 hour.
   - the tag makes a newer push of the same type replace the older one in the notification tray.
5. **Limits from the doc** (non-billing only): at most **2 pushes a day** and **5 a week**. The existing
   per-category one-a-day rule and cooldowns stay. Back-off stays as built (after 5 unopened in a row,
   at most one push per 48 hours, i.e. about half as often; after 10, only the weekly summary). The doc's
   wording "halve the frequency" is met by this; no change in code.
6. **Premium offer back-off (in-app).** When the after-call Premium offer has been closed without buying
   3 times in a row, it is not shown again for 14 days. Recorded on the server so it holds across devices.
   Buying or tapping "Go Premium" resets the count.

## Non-goals (Phase 3)

Weekly summary by email and as an in-app card; "in the app now → in-app instead of push"; the inbox;
email of any kind; new notification types; Tamil.

## Anti-goals

- A learner gets the same reminder twice, or a reminder at night.
- Sinhala that reads like a government letter.
- Prices or "Starter is free" in any message.
- Any message naming Google or Gemini.

## Approaches considered

- **Holding quiet-hour messages.** (a) A `deferred` row in `notification_log` with `send_after` and
  `expires_at`, picked up by the 15-minute scheduler run (chosen: one table, the dedupe key still guards
  it, and the scheduler already runs). (b) A separate queue table (more moving parts, no gain at this
  size). (c) Keep skipping (contradicts the doc).
- **Where the Premium offer count lives.** (a) Server: the offer is logged in `notification_log`
  (channel `in_app`, type `premium_offer`) and dismissals recorded through the existing events endpoint
  (chosen: works across web and phone, and gives the numbers the earlier back-off decision waited for).
  (b) Browser/phone storage only (resets per device; no data for later decisions).
- **Usual practice hour.** (a) Computed in the scheduler from sessions it already loads (chosen; no new
  column). (b) A stored, nightly-updated column (needed only at much larger numbers).

## Design

### Backend

- `messages.ts`: `nudgeMessage(type, ctx, lang)` and `weeklySummaryMessage(week, lang)` with
  `lang: 'en' | 'si'`; `languageOf(nativeLanguage)` maps the profile value. Expiry per type exported
  beside the wording.
- `practice.ts`: `usualPracticeHour(sessions): number | null` (median start hour of the last 10).
- `notification-scheduler.ts`:
  - streak learners are due at 20:00; others at `reminderHourOf(picked, usual)`;
  - loads `native_language` for due learners (store: one query per batch);
  - sends each message with its expiry and tag;
  - also sends `deferred` rows whose `send_after` has passed and that have not expired; drops expired
    ones (status `expired`).
- `notification-policy.ts`:
  - `quiet_hours` becomes a **hold**: the decision says `defer` with `sendAfter` = next 08:00 Colombo;
    the service writes a `deferred` row instead of a skip (dropped at once if it would already be expired);
  - adds the daily cap of 2 and keeps the weekly cap of 5 (non-billing, `status = 'sent'`).
- `senders/fcm-push.sender.ts`: `PushMessage` gains `ttlSeconds` and `tag`; mapped to
  `android.ttl` + `android.notification.tag`, `webpush.headers.TTL` + `webpush.notification.tag`,
  `apns.headers['apns-expiration']` + `apns-collapse-id`.
- Migration `038_notification_defer_and_offer.sql`: `notification_log` gains `send_after timestamptz`,
  `expires_at timestamptz`, `payload jsonb` (the message to send later), `dismissed_at timestamptz`;
  status check gains `deferred`, `expired`; index on `(status, send_after)` for deferred rows.
- In-app Premium offer:
  - `POST /v1/notifications/in-app/premium-offer` (signed-in learner) → `{ show: boolean, logId? }`.
    `show` is false when the last 3 offer rows are all dismissed and the third was less than 14 days
    ago, or the learner is not on Starter. When `show` is true it logs a row (channel `in_app`,
    category `offers`, status `shown`).
  - `POST /v1/notifications/events` accepts `dismissed` beside `opened` and `clicked`; `clicked` on an
    offer row clears the streak (the rule looks at the latest rows only).

### Frontend

- `PremiumStore.openQueuedAfterCall` asks the offer endpoint before opening the sheet; closes report
  `dismissed`, "Go Premium" reports `clicked`. If the request fails, the offer is **not** shown
  (fail quiet, never nag).
- Reminder time choice (user-approved 2026-12-13): the reminder popup and Account › Notifications offer
  **"My usual time"** first, selected by default, then the four fixed times. It saves no fixed time
  (`reminderHour: null`), so the usual-hour rule applies. Confirmation text: "Every day around the time you
  usually practise, unless you have already practised." Before this, the popup always saved 6 PM as a pick,
  which would have stopped the usual-hour rule for almost everyone.
- No other screen changes.

### Maya's voice (applies to every notification, in every language, now and in Phase 3)

Maya is a friendly English-speaking companion, not a reminder system. Every message sounds like a friend
inviting you to chat: warm, casual, encouraging, never nagging or guilt-tripping, never system-like
("Reminder:", "You have not…", "Complete your goal"). Short, spoken phrasing; a question or a "let's";
one light emoji. Sinhala is spoken Sinhala with everyday English words kept. English mirrors the Sinhala
in meaning and warmth rather than translating it word for word.

Per message (user's rules, 2026-12-13):
- Daily reminder: never make the learner feel guilty; invite them into a conversation.
- Streak at risk: celebrate the progress; never threaten to take it away.
- Win-back: reconnecting with a friend, not a warning.
- Weekly summary: the learner's own numbers make it meaningful.
- No practice: encouraging; never make an inactive learner feel bad.

Every number in a message comes from the learner's real activity at send time: streak days from their
practice days, weekly minutes and days from the last 7 days' sessions, days away from their last practice
day. No number is typed into a template.

### Wording

Style set by the user's own example (the daily reminder): spoken Sinhala, English words kept, a light
emoji. A native speaker checks all five before release.

| Type | Sinhala title | Sinhala body |
|---|---|---|
| Daily reminder | අද මායා එක්ක කතා කළේ නැද්ද තාම? 👀 | මායා එක්ක පොඩි chat එකක් දාමුද? විනාඩි කිහිපයක් English කතා කරමු! 😊 |
| Streak at risk | ඔයාගේ දවස් {streak} streak එක! 🔥 | දවස් {streak}ක් දිගටම practice කළා! අදත් මායා එක්ක පොඩි chat එකක් දාලා streak එක දිගටම තියාගමුද? |
| 3-day win-back | මායාට ඔයාව මතක් වුණා 🥺 | අපි අන්තිමට chat කරලා දවස් {days_away}ක් නේද? අද විනාඩි 2කින් ආයෙත් පටන් ගමුද? ❤️ |
| Weekly summary | මේ සතියේ ඔයා නියමයි! 🎉 | දවස් {days}ක්, විනාඩි {minutes}ක්! ඔයා මේ සතියේ හොඳට practice කළා. ලබන සතියෙත් මේ ගමන යමු! 💪 |
| Weekly summary, no practice | මේ සතියේ අපි ආයෙත් පටන් ගමුද? ✨ | මේ සතියේ තාම chat එකක් දැම්මේ නැහැ නේද? කමක් නෑ! අද මායා එක්ක පොඩි කතාවකින් පටන් ගමු. ❤️ |

These are the user's final Sinhala texts (2026-12-13); use them exactly, filling only the placeholders.

| Type | English title | English body |
|---|---|---|
| Daily reminder | Haven't chatted with Maya yet today? 👀 | How about a quick chat? Let's speak a little English together! 😊 |
| Streak at risk | Your {streak}-day streak! 🔥 | {streak} days of practice in a row! Want to keep it going with a quick chat with Maya today? |
| 3-day win-back | Maya was thinking of you 🥺 | It's been {days_away} since we last chatted, hasn't it? Let's pick it up again with just 2 minutes today ❤️ |
| Weekly summary | You did great this week! 🎉 | {days}, {minutes}! You practised really well this week. Let's keep it going next week! 💪 |
| Weekly summary, no practice | Shall we start fresh this week? ✨ | No chats with Maya yet this week? That's okay! Let's start with a little chat today ❤️ |

In English, `{days}`, `{minutes}` and `{days_away}` are filled with the unit and the right plural ("1 day", "4 days",
"23 minutes").

## Testing

- Unit tests (vitest, backend): language mapping; usual hour (median, clamp, no sessions → 18, picked
  hour wins); 20:00 streak timing; one nudge a day; quiet-hours defer → sent at 08:00 / expired → dropped;
  daily cap 2; offer rule (3 dismissed within 14 days → hidden; a click resets; non-Starter → hidden);
  FCM message carries TTL and tag on all three platforms; Sinhala text has no `{` left unfilled.
- Frontend (vitest): offer not opened when the endpoint says no or fails.
- Manual on the Pixel and Safari with the test account, as in Phase 2.

## Left to the builder

Exact SQL and index names; how the deferred send reuses `sendToUser` (it must re-check the kill switch
and opt-outs at send time); test names.

## Calls made by Claude (check these)

- Tamil speakers get English for now.
- Usual hour clamped into 8–20 rather than shifted to the next morning.
- Expiry values per type (doc gives midnight for reminders and streak, 2 days for win-back, 7 days for
  the weekly report; admin test 1 hour is mine).
- If the offer check fails, no offer is shown.
- Back-off rule left as built (it already halves the rate).
