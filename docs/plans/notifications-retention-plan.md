# Notifications Plan: Retention, Personalisation and Premium Upgrades

*Written 2026-12-11. Status: proposal, awaiting approval.*

## 1. Goal

Bring learners back to practise with Maya every day, and move Starter learners to Premium at the moments they feel the limit, **without** becoming the app whose notifications people switch off.

**Today:** 2,000+ learners, all on the web app (app.speakwithmaya.com). Android and iOS apps are coming soon.

**Success looks like:**

| Metric | Why it matters |
|---|---|
| Notification opt-in rate (target 40%+ of active learners) | Nothing else works without it |
| D1 / D7 / D30 retention | The main retention goal |
| Practice days per learner per week | Habit strength |
| Starter → Premium conversion | Revenue |
| Opt-out / "turn off" rate (keep under 2% per month) | The guard rail: if this climbs, we're over-sending |

Every notification type is measured against a **10% holdout group** that doesn't get it. That's the only way to know a notification brings people back, rather than just being opened by people who would have come anyway.

## 2. What exists today

| Piece | Where | Use for notifications |
|---|---|---|
| Firebase Messaging (native) | `maya-frontend` (installed, unused) | Phone-app push later |
| Streaks, XP, daily goal (`daily_goal_minutes`) | `sessions.service.ts`, `xp-rules.ts`, `profiles` | Personalisation |
| Roadmap levels (Starter = Level 1 only) | `roadmap/` | Progress and upgrade moments |
| Starter 5 min/day, 2 hints per call; Premium unlimited, 50 hints/month, intro offer | `billing/plan-rules.ts` | Upgrade moments |
| SMS sending + tracked links (`?r=` click tracking) | `auth/sms/`, migration 024 | SMS channel and click tracking |
| Promotion campaigns with "comeback" rewards | `auth.controller.ts` admin promotions | Win-back offers |
| Scheduled jobs (`@nestjs/schedule`) | `subscription-reconciliation.service.ts` | Pattern for the scheduler |
| In-app popups (`PlanPopupsHost`) | `components/premium/` | In-app messages |
| Realtime app events | `realtime/events.service.ts` | Live in-app messages |

**Missing:**
- No service worker and no web app manifest, so the web app **cannot receive push notifications at all** yet.
- No table for device tokens, notification preferences or a send log.

## 3. Channels

| Channel | Reaches | Cost | Use for |
|---|---|---|---|
| **In-app messages** (banners, cards, modals) | Everyone who opens the app; no permission needed | Free | Upgrade moments, progress, announcements. **Biggest reach today.** |
| **Web push** (Firebase Cloud Messaging for web) | Android Chrome and desktop: anyone who allows it. **iPhone: only if the learner adds the app to the Home Screen (iOS 16.4+)** | Free | Daily reminders, streaks, re-engagement |
| **SMS** (existing provider) | Everyone (we have every phone number) | Paid per SMS | Win-back after 7+ days away; important billing notices |
| **Phone-app push** (Firebase, same backend) | Android/iOS app users, after they allow it | Free | Everything web push does, more reliably |

**One sending service for all channels.** Firebase Cloud Messaging uses the same API for web, Android and iOS. When the apps launch, they register their device tokens with the same backend endpoint, and every notification built for the web works in the apps with no new backend work.

**Order of preference per learner:** phone-app push → web push → SMS (only for the types marked SMS below). In-app messages appear whenever the learner opens the app, whatever else they got.

## 4. Getting permission (opt-in)

The browser and the phones show their permission prompt **once**. If the learner says no, it's very hard to ask again. So:

1. **Never ask on first load.**
2. **Ask with our own screen first** (a "soft ask"), at a happy moment:
   - right after the first completed call, with feedback on screen: *"Want Maya to remind you to practise tomorrow? Keep your streak going."* **[Yes, remind me]** / **[Not now]**
   - when a streak reaches 3 days
   - when the learner sets or changes their daily goal
3. Only on **"Yes"** do we trigger the real browser/phone prompt.
4. On "Not now", wait 7 days before asking again, at most 3 times in total.
5. **iPhone web users:** show an "Add Maya to your Home Screen" guide first (Share → Add to Home Screen). Push only works after that.

**Learner settings:** a "Notifications" screen with on/off per category (Practice reminders, Progress, Offers) and a preferred reminder time. Every marketing SMS ends with an opt-out.

## 5. The notification catalogue

**Categories:** *T* = transactional (always sent; no opt-out needed), *R* = practice reminders, *P* = progress, *O* = offers and upgrades (marketing; strictest limits).

Variables in `{braces}` are filled per learner (see section 6). Each message gets English and Sinhala versions; Tamil comes later.

### A. Getting started (first 7 days)

| # | Trigger | Channel | Example | Cat |
|---|---|---|---|---|
| A1 | Signed up, no first call after 2 hours | Push, then SMS after 24 h | "{name}, Maya is ready for your first 2-minute chat. No pressure, just say hello 👋" | R |
| A2 | First call completed | In-app | "Great start! Come back tomorrow to keep improving: {top_fix} is your first thing to practise." | P |
| A3 | Day 1, no call yet today | Push | "Day 2 is where habits start. 5 minutes with Maya?" | R |
| A4 | Day 3, fewer than 2 calls in total | Push | "Your third chat is where it starts to feel easier. Try a {suggested_topic} conversation today." | R |
| A5 | Day 7, active ≥ 3 days | Push + in-app | "One week in! You've spoken for {total_minutes} minutes and fixed {fixes} mistakes." | P |

### B. Daily habit

| # | Trigger | Channel | Example | Cat |
|---|---|---|---|---|
| B1 | Learner's usual practice hour (learned from past sessions; default 7 pm), no practice yet today | Push | "Your {daily_goal}-minute practice is waiting. Today: {suggested_topic}." | R |
| B2 | **Streak at risk:** streak ≥ 2, no practice today, 8 pm | Push | "🔥 Don't lose your {streak}-day streak! One quick chat keeps it alive." | R |
| B3 | Streak milestone (3, 7, 14, 30, 50, 100 days) | Push + in-app | "{streak} days in a row! Keep it going." | P |
| B4 | Daily goal reached | In-app | "Goal done for today ✅ See you tomorrow." | P |
| B5 | **Starter: minutes refilled** (next day, learner used all minutes yesterday) | Push | "Your 5 minutes are back! Pick up where you left off: {last_topic}." | R |

### C. Progress and feedback

| # | Trigger | Channel | Example | Cat |
|---|---|---|---|---|
| C1 | Weekly summary, Sunday 6 pm | Push + in-app card | "Your week: {week_minutes} min, {week_xp} XP, best improvement: {improvement}." | P |
| C2 | Roadmap level completed | Push + in-app | "Level {n} complete 🎉 Level {n+1} is about {next_level_theme}." | P |
| C3 | XP or rank milestone | In-app | "You passed {xp} XP!" | P |
| C4 | A mistake repeated across 3+ sessions | Push (max 1 a week) | "You've been saying '{mistake}'. Maya has a 3-minute drill to fix it." | P |

### D. Win-back (inactive learners)

| # | Days inactive | Channel | Example | Cat |
|---|---|---|---|---|
| D1 | 3 days | Push | "Maya misses you! Your {streak_best}-day best streak is waiting to be beaten." | R |
| D2 | 7 days | Push, then SMS if no push | "{name}, a 2-minute chat today keeps your English fresh. {link}" | R |
| D3 | 14 days | Push / SMS + in-app on return | "New conversations added: {new_scenario}. Come try it. {link}" | R |
| D4 | 30 days | SMS + **comeback reward** (existing promotions) | "Come back this week and get {reward}. {link}" | O |
| — | After D4 with no return | — | **Stop.** No more re-engagement messages until the learner returns. | — |

### E. Starter → Premium (upgrade moments)

These are the most sensitive. Rules: **at most 1 offer notification every 3 days and 2 per week**, never on the same day as a reminder, and they stop for 14 days after a learner dismisses 3 in a row.

| # | Moment | Channel | Example | Cat |
|---|---|---|---|---|
| E1 | **Daily minutes used up** (during the call) | **In-app only**, immediately | "You've used today's 5 minutes. Keep talking now with Premium: unlimited practice, {intro_price} for your first {intro_months} months." **[Go Premium]** / [Come back tomorrow] | O |
| E2 | Used all minutes on 3 of the last 5 days | Push | "You're practising every day 💪 With Premium you'd never hit the 5-minute limit." | O |
| E3 | Out of hints in a call | In-app | "Need more hints? Premium includes {hints} a month." | O |
| E4 | Completed Level 1 (Starter's last level) | Push + in-app | "You finished Level 1! Levels 2+ are unlocked with Premium." | O |
| E5 | Intro offer: first view without buying, then 3 days later | Push | "Your intro price ({intro_price}/month for {intro_months} months) is still available." | O |
| E6 | Reached a 7-day streak on Starter | In-app | "7 days strong. Ready for unlimited practice?" | O |

### F. Premium lifecycle

| # | Trigger | Channel | Cat |
|---|---|---|---|
| F1 | Welcome to Premium: what's unlocked | Push + in-app | T |
| F2 | Renewal in 3 days (amount, date) | Push + SMS | T |
| F3 | Intro price ending: next charge is the full price | Push + SMS, 5 days before | T |
| F4 | Payment failed, card update needed | Push + SMS + in-app | T |
| F5 | Hints running low (≤ 5 left) → hint packs | In-app | O |
| F6 | Cancelled: "you keep Premium until {end_date}" + one win-back offer 2 days before it ends | Push | T + O |
| F7 | Premium ended, back on Starter | In-app | T |

### G. Starter mobile-operator billing

| # | Trigger | Channel | Cat |
|---|---|---|---|
| G1 | Daily operator charge failed (not enough credit) | In-app + SMS | T |
| G2 | Subscription reactivated / unsubscribed confirmations | SMS (operator flow already does some of this) | T |

### H. Product and service

| # | Trigger | Channel | Cat |
|---|---|---|---|
| H1 | New conversations or features (admin-sent) | Push + in-app | P |
| H2 | Planned maintenance (existing maintenance overlay) | In-app + push to recently active learners | T |

## 6. Personalisation

**Level 1: variables in templates (build first).** Per-learner values computed when sending:

`{name}`, `{streak}`, `{streak_best}`, `{daily_goal}`, `{last_topic}`, `{suggested_topic}` (next roadmap scenario), `{top_fix}` / `{mistake}` (most frequent correction from session feedback), `{total_minutes}`, `{week_minutes}`, `{week_xp}`, `{improvement}`, `{level}`, `{intro_price}`, `{intro_months}`, `{hints}`, `{link}` (tracked deep link).

Prices always come from the plan catalogue, never typed into templates.

**Level 2: timing (build second).** Send at each learner's **usual practice hour**, the median start time of their last 10 sessions (Asia/Colombo), instead of one fixed time for everyone. We test this against fixed-time sending.

**Level 3: choosing the message (later).** Several versions of each notification are A/B tested; the scheduler gradually favours the version with the best *return rate* (not open rate).

**Level 4: AI-written lines (optional, later).** Gemini writes one short line from the learner's last session ("Yesterday you practised a job interview; today let's work on salary questions"). This only goes ahead with guard rails: a template fallback, a length limit, no personal details from the conversation on the lock screen, and a review sample in the admin panel. It's not needed to get most of the benefit.

**Lock-screen privacy:** a notification never shows the content of a learner's conversation or their mistakes word for word on the lock screen, only generic wording. Details show once the app opens.

## 7. Rules that protect learners (and our reputation)

| Rule | Value |
|---|---|
| Quiet hours | No push or SMS between 9 pm and 8 am, Asia/Colombo (transactional billing messages can wait until 8 am too) |
| Daily cap | Max 1 reminder + 1 progress push a day; max 1 offer every 3 days |
| Weekly cap | Max 5 non-transactional pushes a week |
| Ignore back-off | 5 notifications in a row unopened → halve the frequency; 10 → only weekly summary |
| De-duplication | The same notification type is never sent twice to the same learner within its cool-down |
| Skip if active | No reminder if the learner practised in the last 2 hours |
| Opt-outs | Per category, honoured immediately; marketing SMS ends with an opt-out |
| SMS budget | Monthly SMS cap set in admin; win-back SMS only after push isn't available or wasn't opened |
| PDPA | Record when and how consent was given; data deletion removes tokens and the send log |
| Kill switch | Admin can pause all non-transactional sending instantly |

## 8. How it's built

**Backend (`maya-backend`): new `notifications` module**

```
notifications/
  notification-devices      register/unregister token (web, android, ios)
  notification-preferences  categories on/off, reminder hour, quiet hours
  notification-templates    type, category, channel, en/si text with {variables}, active
  notification-scheduler    cron every 15 min: finds learners due for each rule
  notification-triggers     event-driven: minutes used up, call completed, level done, payment failed
  notification-policy       caps, quiet hours, cool-downs, holdout group, back-off
  senders/                  fcm.sender (firebase-admin; web + Android + iOS), sms.sender (existing provider), in-app (realtime events + inbox)
  notification-log          every send: who, what, channel, sent/opened/clicked/converted
```

**New tables (one migration):**
- `notification_devices`: user_id, platform, token, created_at, last_seen_at
- `notification_preferences`: user_id, reminders, progress, offers, reminder_hour, consent_at, consent_source
- `notification_templates`: id, type, category, channel, locale, title, body, deep_link, active
- `notification_log`: id, user_id, type, channel, template_id, sent_at, opened_at, clicked_at, converted_at, holdout
- `in_app_messages`: user_id, type, payload, created_at, seen_at, dismissed_at

**Web app (`maya-frontend`)**
- Web app manifest and a service worker that shows Firebase messages and opens the right screen on tap
- Soft-ask prompt, "Add to Home Screen" guide for iPhone, and a Notifications settings screen. **These need designs in `design/inbox/` first**, per the design-intake rule.
- Firebase web SDK in a `*.web.ts` file; the phone apps use the native Firebase files already in place
- In-app message host (extend `PlanPopupsHost`) and a small inbox
- Report opens and clicks (tracked links, like the SMS click tracking)

**Admin panel**
- Template editor with live preview (English/Sinhala)
- Rules on/off and caps
- Manual campaigns: audience builder reusing promotion audiences, test send to yourself, schedule
- Dashboard: sent → opened → returned to practice → upgraded, per notification type, against the holdout

**Security:** device tokens are only accepted for the logged-in user; the Firebase service-account key stays on the server (never in the client); template variables are escaped; admin endpoints use `AdminGuard`.

## 9. Phases

| Phase | Scope | Outcome |
|---|---|---|
| **1. Foundations** (≈ 1 week) | Tables, device/preference endpoints, Firebase sender, send log, policy (caps, quiet hours, holdout), web manifest + service worker, soft-ask, settings screen | Learners can opt in; we can send safely and measure |
| **2. Core five** (≈ 1 week) | In-app **E1** (minutes used up → Premium), **B2** streak at risk, **B1** daily reminder, **D1** 3-day win-back, **C1** weekly summary | Covers the biggest retention and upgrade moments |
| **3. Full catalogue** (≈ 2 weeks) | Groups A, the rest of B–F, G, H; Sinhala text; usual-practice-hour timing; SMS fallback for win-back | All notification types live |
| **4. Admin and optimisation** (≈ 1–2 weeks) | Template editor, manual campaigns, dashboard, A/B testing | The team runs it without developers |
| **5. Phone apps** (with the app launch) | Register native tokens, ask permission after the first good call, deep links | Apps get everything above, with no new backend work |
| **Later** | AI-written lines (Level 4), Tamil, email | Optional extras |

Phase 2 goes live for the 10% holdout split from day one, so after 2–3 weeks we can see which notifications actually bring learners back.

## 10. Decisions needed

1. **Languages:** English + Sinhala from the start, or English only first?
2. **SMS budget:** how much per month for win-back SMS (cost per SMS × up to ~2,000 learners)?
3. **Comeback reward** for 30-day win-back: what reward (e.g. bonus minutes, discounted first month)?
4. **Designs:** soft-ask prompt, iPhone "Add to Home Screen" guide, Notifications settings screen, in-app upgrade card. Who will provide them?
5. **Consent wording** for the privacy policy (PDPA) covering reminders and offers.

## 11. Facts to verify before building

Per `docs/facts.md` rules, check against official docs and record:
- Firebase Cloud Messaging for web: current JS SDK version, VAPID key setup, service-worker requirements with Expo web's static output
- iOS web push requirements (Home Screen web app, iOS version)
- `firebase-admin` HTTP v1 sending API and limits
- SMS provider per-message cost and sender-ID rules for marketing messages in Sri Lanka
- Android 13+ notification permission behaviour for the phone apps
