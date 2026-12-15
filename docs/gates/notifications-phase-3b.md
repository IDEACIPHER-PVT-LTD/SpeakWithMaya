# Gate report: Notifications Phase 3 Part B (the rest of the catalogue)

**Status: APPROVED by the product owner on 2026-12-14.** Merged into `development` in PR #49. Nothing has been sent for real yet.

Plan: `docs/superpowers/plans/2026-12-13-notifications-phase-3b-catalogue.md`. Spec: `docs/superpowers/specs/2026-12-13-notifications-phase-3-design.md` (Part B). Branch `feat/notifications-foundations` (merged into `development`, PR #49).

## What now works

Every non-email row of the 31-row catalogue fires from its real event. Each one goes out the Part A way: in the app → an in-app item; away → a push if the rules allow; the bell keeps it in both cases.

| Row | Fires from | Shows as |
|---|---|---|
| First call done | call finish | toast |
| Daily goal done | call finish | toast (bell if another toast came from the same call) |
| Streak milestone 3/7/14/30/50/100 | call finish | toast; push when away |
| XP milestone (new XP level) | call finish | toast |
| Level complete | roadmap progress save | toast; push when away |
| Level 2 preview (Starter, after Level 1) | roadmap progress save | For-you card |
| Hints low (1 to 5 left) | hint spent | For-you card, once a week |
| Out of hints (Starter, in a call) | hint refused | bell, once a day |
| Welcome to Premium | any Premium payment by a learner who was not Premium | For-you card |
| Payment failed | renewal, retry or legacy installment failure | urgent bar with Pay now and Change card; push |
| Back on Starter | cancelled Premium ends (nightly job) | For-you card |
| Premium ending | scheduler, 10:00, 2 days before | push + bell |
| Intro price ending | scheduler, 10:00, 5 days before the first full-price charge | push + bell |
| First call nudge | scheduler, from 2 h after sign-up | push + bell |
| Day 2 nudge, third chat | scheduler, learner's reminder hour | push + bell (replaces that day's daily reminder) |
| Minutes are back | scheduler, 08:00, Starter who used all 5 minutes yesterday | push + bell |
| A week away | scheduler, reminder hour, 7 days since practice | push + bell |
| Upgrade: minutes used on 3 of 5 days | scheduler, Starter with offers consent | push + bell, once a week |
| Upgrade: viewed the intro offer | scheduler, 3 days after the view | push + bell |
| Maintenance | admin, Maintenance page, "Tell learners" | urgent bar until the window ends; push |
| New conversations | admin, same card | For-you card; push |

A Premium payment resolves the payment item and every waiting upgrade item at once. Billing messages ignore quiet hours, caps, holdout and the kill switch, as decided.

Not built here: emails (Part C), the "minutes ran out in a call" card (the existing daily-limit popup covers that moment), the repeated-mistake push, the first-week row, and the 7-day streak popup with the Premium offer.

## Text decisions (user, 2026-12-13)

- In-app-only messages now show Sinhala (written by Claude, user asked). **Approved by the user on 2026-12-14**, with xp_level_up and hints_low reworded at their request. The approved English text is kept beside each one in `catalogue.ts`:

| Type | Sinhala (shown) | English (kept) |
|---|---|---|
| first_call_done | පළවෙනි chat එක ඉවරයි! 🎉 / ඔයා කොහොමද කළේ කියලා feedback එකෙන් බලන්න. | Your first chat is done! 🎉 / See how it went in your feedback. |
| daily_goal_done | අද goal එක complete! ✅ / අද විනාඩි {goal}ක් කතා කළා. නියම වැඩක්! | Daily goal done ✅ / You spoke for {goal} minutes today. Nice work! |
| xp_level_up | නියමයි! දැන් ඔයා Level {n} ⭐ / දිගටම chat කරලා ඊළඟ level එකටත් යමු. | You reached Level {n}! ⭐ / Keep chatting with Maya to reach the next level. |
| welcome_premium | Premium එකට සාදරයෙන් පිළිගන්නවා 👑 / තව talk time සහ hints unlock වුණා. මොනවද තියෙන්නේ කියලා බලන්න. | Welcome to Premium 👑 / More talk time and hints are unlocked. See what's included. |
| level2_preview | Level 2 lock වෙලා 🔒 / {topic} practice කරන්න Premium ගන්න. | Level 2 is locked 🔒 / Go Premium to practise {topic}. |
| out_of_hints | තව hints ඕනෙද? 💡 / Premium එකේ මාසෙකට hints {n}ක් තියෙනවා. | Need more hints? / Premium includes {n} a month. |
| hints_low | ඔයාට ඉතුරු hints {n}ක් විතරයි / ඕනම වෙලාවක තව hints ගන්න පුළුවන්. ගත්ත hints වලට expiry එකක් නැහැ. | Only {n} hints left / Top up any time. Bought hints never expire. |
| back_on_starter | ඔයා දැන් Starter එකේ / ඔයාගේ Premium ඉවර වුණා. Starter එකෙන් හැමදාම practice කරන්න පුළුවන්. | You're on Starter now / Your Premium has ended. You can keep practising every day on Starter. |

- Streak milestone push: every streak of 7 days or more uses the canvas text "සතියක්ම" (a whole week). The 3-day milestone keeps "දවස් 3ක්ම", because 3 days is not a week.
- Intro price ending: the timing rule below is confirmed.
- Premium ending: only learners who cancelled, 2 days before Premium ends (as built).

## Rulings

- Expiries follow the approved doc's "Expires" column. Upgrade nudges last 3 days; pushes for "until fixed" messages live 7 days on the device.
- XP milestone means reaching a new XP level during this call; at most one toast per call (streak, then level, then first call, then goal).
- Day 2 = the day after sign-up, practised on the sign-up day; third chat = two days after sign-up with fewer than 2 calls.
- First call nudge is due from 2 h to 26 h after sign-up; the scheduler runs 08:00–20:00, so night sign-ups get it in the morning.
- Intro price ending needs: an ACTIVE card subscription with no intro cycles left, installments paid equal to the intro months, and the next charge 5 days away (confirmed).
- Premium ending uses plan status `canceled` and `minutes_reset_at` as the end date.
- A failed first charge at checkout gets no payment item (the learner never had Premium). Pro Pass trials ending get no Back on Starter card.
- Pay now reuses the saved-card retry used on Home and Account; Change card opens Account. Only the desktop urgent bar shows the second button, as on the boards.
- New conversations opens the Roleplays tab (`/roadmap`).

## Checks

- Backend: `npx vitest run` → 607 passed, 4 skipped. `tsc` clean outside the old `src/live` and `src/sessions` spec errors.
- Frontend: `npx vitest run` → 67 passed; `tsc --noEmit` clean; lint has no new errors (the Maintenance page's old errors remain).
- A backend copy booted against the local database (fake pushes, scheduler off) and the new routes answered 401 without a token.
- Final review: self-review by the author (no separate reviewer this time). It found one bug (the missing `/roleplays` screen), fixed test-first.

## Deploy order

No new migration in Part B. Migrations 035–039 still run on production before the backend deploy. Then the backend, then the frontend.

## How to try it locally without real pushes

Start the backend with `NOTIFICATIONS_SENDER=fake` (your `.env.localdb` has `fcm`, which sends real pushes). Then finish a call, pass a level, spend hints, or use Admin → Maintenance → Tell learners.
