# Gate: Admin › Notifications

**Branch:** `feat/notifications-foundations` (local, not pushed)
**Scope (your answers, 13 Dec 2026):** edit the push and in-app text of the automatic messages; send custom messages by push and in-app to everyone active recently, by plan, to learners who are away, or to one learner. Emails keep the text in the code.
**Status:** built and tested against the local database with the fake push sender. The page hasn't been opened in a running app yet.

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

## Limits

- None known beyond "Not done" above.

## Before deploy

- Run migration **042** on production after 035–041, before deploying the backend.
