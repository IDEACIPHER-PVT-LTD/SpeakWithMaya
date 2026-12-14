# Gate: Admin › Notifications

**Branch:** `feat/notifications-foundations` (local, not pushed)
**Scope (your answers, 13 Dec 2026):** edit the push and in-app text of the automatic messages; send custom messages by push and in-app to everyone active recently, by plan, to learners who are away, or to one learner. Emails keep the text in the code.
**Status: APPROVED by the product owner on 2026-12-14.** Built and tested against the local database with the fake push sender; merged into `development` in PR #49. Not yet checked with real data.

## What was built

| Item | What it does |
|---|---|
| Menu | New **Notifications** item under System & Broadcasts (`/admin/notifications`). |
| Pause all | Shows whether notifications are on and turns the existing kill switch on or off, with a confirm. Paused: only billing and account messages go out. |
| Send a message | Title (80), message (200), what a tap opens (nothing, Home, Roadmap, History, Premium, Account), **News** or **Offer**, and who gets it: **Everyone**, **Active recently** (chatted in the last N days), **Away** (no chat for N+ days, signed up before then), or **One learner** (by phone number). Plan: all, Starter or Premium. **Count learners** before sending; Send asks again with the number. |
| How it reaches learners | Every learner in the group gets a For-you item on Home (kept 7 days). A push goes only when they aren't in the app, and follows the usual rules: their switches (News = progress, Offer = only with offers allowed), no push 21:00–08:00 (it waits), daily and weekly limits, pause. Unlike automatic messages, nobody is held back in the 10% comparison group. |
| Delivery queue | Send only records the message and puts every learner in a queue (`notification_admin_send_targets`). A worker on every server checks it every 10 seconds and takes 100 learners at a time. Each learner is marked done as they're reached, so **a restart or crash loses nothing**: the next run carries on. A learner a stopped server left half-sent is tried again after 10 minutes; the send's own key stops a second push or in-app item. Two servers never take the same learner. **While notifications are paused the queue waits** (nothing is used up) and continues on resume. Learners still waiting after the message's 7 days are dropped, not reached late. A delivery that fails is marked failed and the rest carry on. |
| Sent messages | The last 20, with time, type, audience, link, progress ("118 of 500 reached · 380 waiting · 2 failed"), pushes delivered and opens. |
| Automatic messages | All 25 automatic messages, grouped Progress, Reminders, Billing and account, Offers. Each shows Default, Edited or Off. **Edit** opens the Sinhala title and message (plus English for the 3 reminders and 2 weekly reports, which have English pushes), an on/off switch, and **Use default**. Words like `{streak}` are filled in from the learner's data; the page lists the ones each message can use and refuses others. |
| Rules the server enforces | Billing and account messages (payment failed, Premium ending, intro price ending, welcome to Premium, back on Starter, hints low) can be edited but not turned off. Titles up to 80 characters, messages up to 240. A saved text is used within a minute. A language left as the code text isn't saved, so later code changes still reach it. If the saved texts can't be read, the code text is sent (a send never fails because of this). |
| Database (migration 042) | `notification_texts` (one row per edited message) and `notification_admin_sends` (one row per custom message). RLS on, no policies, backend only. |

## Checks

- Backend: 827 tests passed, 4 skipped (was 792). Type check: no new errors.
- Frontend: 77 tests passed, type check clean, lint clean on the new files (one old warning in the sidebar).
- Local database: migration 042 run twice without errors. Store checks against the real tables: 13 of 13 passed (texts saved, changed and reset; plan filters; phone lookup; send history; push and open counts; clean-up).
- Local server on port 3999 (fake push sender): no admin token → 401; 25 messages listed; a `{price}` placeholder in Streak at risk refused; turning off Payment failed refused; save and reset worked; counts for everyone and active Starter learners right; 0 days refused; unknown phone → "No learner has that phone number."; a link to another site refused; a send to one learner made the For-you item (with Open → /roadmap) and a push held until 08:00 (it was 22:38). Test rows removed; the server was stopped.
- Queue (added after the first check): backend 838 tests passed (11 new: queue, restart, batches, half-sent retry, pause, 7-day drop, failures, two servers at once, turned-off messages in the scheduler), frontend 78.
  - Local database: migration 042 run twice again; 10 of 10 queue checks; **four store instances draining 302 learners at once claimed each learner exactly once**. The 300 throwaway learners were removed.
  - Real restart on the local server: paused, sent to 2 learners (2 waiting), stopped the server, started it again (still 2 waiting), resumed: both reached 6 seconds later, one in-app item each. Test rows removed, kill switch back off, server stopped.
- Scheduler runs, real and dry, now report messages turned off in Admin › Notifications under `turnedOff` (and in `skipped`), and a dry run leaves them out of `planned`, using the same check as the real send.
- Not done: the page wasn't opened in a browser.

- English counted words (added after): `{daysText}`, `{minutesText}`, `{daysAwayText}` and `{streakText}` bring their own word ("1 day", "3 days", "1 minute"). The English defaults in the editor use them, and the server refuses English like "{days} days" with the placeholder to use instead. Sinhala isn't checked: it uses the same word for any number. 842 backend tests passed.

## Message language and page redesign (added after)

- **Message language setting** at the top of the page: Sinhala for everyone (default), English for everyone, or by country (+94 numbers get Sinhala; everyone else, and learners without a number, get English). It covers push and in-app, automatic and custom messages; emails are unchanged. It replaces the old rule that sent English pushes to learners whose first language is English or Tamil. This also changes the earlier decision that in-app messages are Sinhala for everyone: they now follow the setting. The weekly report card in the app stays English.
- **English for every automatic message.** 12 messages had no English text; drafts were written for them (flagged for approval below). Both languages can be edited for all 25.
- **Custom messages in two languages.** The form asks for every language the setting sends; each learner gets their language, or the other one if the message has only one.
- **Page redesign:** counts at the top (automatic messages, on, edited, turned off, language), a settings panel (language and pause), and tabs for Automatic messages, Send a message and Sent. Sinhala and English sit side by side, with "Sent" on the language learners currently get. The form gaps came from a field style that set a 220 px minimum size, which became height in a column; fields now take only the height they need.
- Migration 043 run twice on the local database: language defaults to Sinhala; an unknown language and a custom message with no text are refused; an English-only message is accepted.
- Checks: backend 863 passed (4 skipped); frontend 83 passed; tsc and eslint clean on the changed files.
- Not done: the redesigned page wasn't opened in a browser.

### English drafts: approved by the user on 2026-12-14

streak_milestone, level_complete, payment_failed, premium_ending, intro_ending, first_call_nudge, day2_nudge, day3_nudge, minutes_back, week_away, upgrade_minutes, upgrade_intro (in `maya-backend/src/notifications/catalogue.ts`; also shown and editable in Admin › Notifications).

## Your own automatic messages, Send message button, duplicates removed (added after)

- **Send message** is a button at the top of the page (a pop-up), not a tab. One title and one message, sent exactly as typed to everyone, whatever the language setting.
- **Your automatic messages** (Automatic messages tab, above the built-in ones): name, Sinhala and English text, daily / weekly (a weekday) / monthly (day 1–28) at a whole hour 8 AM–8 PM Colombo, to everyone, active or away learners by plan, with link, type and on/off. Each run is an ordinary custom send: same queue, each learner's language from the setting, listed under Sent with an "Automatic" tag. A run missed at its hour (server down) still goes later the same day; one run per day, claimed with a single UPDATE so two servers never both send it.
- **Duplicates removed:** the Maintenance & SMS page already sent the maintenance notice and the new-conversations message (`LearnerNoticeCard`); the copies added to Notifications › System messages were removed, and so was the page's new-conversations option (the same as Send message). The downtime heads-up now sits after the maintenance screen text and preview on that page. System messages is a read-only list. The sidebar entry reads "Maintenance & SMS".
- Migration 044 run twice on the local database; store checked against the real table: 10 of 10 (save, change, a day claimed once by three at once, the next day, the table refusing weekly without a day, sends keeping and then losing the link when the message is deleted).
- Checks: backend 877 passed (4 skipped); frontend 84 passed; tsc clean; eslint clean on the changed files (maintenance page: 6 old errors, was 7).
- Not done: neither page was opened in a browser.

## Notification engagement (Analytics › Notifications)

- New tab on the Analytics dashboard, 7 / 30 / 90 days. Counted separately: learners reached, learners who opened (push tapped or in-app message read), and learners who started a conversation within 24 hours of opening. Also: the effect against the 10% holdout, a funnel, day-by-day chart, push vs in-app, and every message ranked by how often it led to a conversation (fewer than 20 sends kept at the bottom).
- Real learners only, same test-account rules as the rest of Analytics. Receipts and other must-send messages are left out.
- Counted in the database by migration 045 (`admin_notification_engagement`); endpoint `GET /v1/admin/notifications/engagement?days=`. Until 045 runs, the tab says to run it.
- Checks: function run on the local database with sample learners (test account, receipt, failed send and a 40-day-old send all left out; holdout counted; your own message grouped under its title). Endpoint called on the local backend. Backend 885 passed, frontend 91 passed, tsc and eslint clean on the new files.
- Not done: the tab was not opened in a browser.

## "Also send by email" (added 2026-12-14)

- Send message and your scheduled messages have an **Also send by email** switch. News goes from newsletter@speakwithmaya.com, offers from marketing@speakwithmaya.com. The email uses the English text when there is one (all Maya email is English), else the text as typed, with an **Open Maya** button to the chosen screen.
- Same rules as the other non-essential email: learners with an email address only; outside Sri Lanka only once confirmed; unsubscribe link and one-click unsubscribe; held between 9 PM and 8 AM; at most 2 such emails a learner a week (shared with weekly reports and reminders).
- New email setting **News and offers** (Account › Notifications, the unsubscribe pages and spam complaints), so learners can stop these and keep weekly reports. Migration **046**.
- The Sent list shows how each send's emails went (sent, not sent, waiting, failed). Plan: Resend Pro (user, 2026-12-14); the free plan's 100 a day would spread a big send over days.
- **Wording (approved by the user on 2026-12-14):** the switch hints in Send message and the scheduled-message editor; the email footer "You get this because you get news and offers from Maya." with "Stop news and offers"; the app's setting "News and offers / New features and special offers from Maya, now and then."; the unsubscribe pages' "news and offer emails".
- Checks: backend 901 passed, frontend 94 passed, tsc and eslint clean on changed files. On the local backend: a message with email to one learner was queued as a news email and skipped for "no email address"; the test rows were then removed. No real email sent.

## Limits

- None known beyond "Not done" above.

## Before deploy

- Run migrations **042**, **043**, **044**, **045** and **046**, in order, on production after 035–041, before deploying the backend. Until 043 runs, the backend reads the language as Sinhala, but custom messages can't be saved.
