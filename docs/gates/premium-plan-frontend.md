# Gate: Premium-only plan + hint packs — frontend (Phase 4) and admin (Phase 5)

Plan: `docs/plans/premium-single-plan-plan.md`. Backend gate: `premium-plan-backend.md`. Date: 2026-12-06.

## Done
- **Popups** (`maya-frontend/src/components/premium/`, mounted once in `app/_layout.tsx`):
  Premium sheet (intro price with 3,600 struck out, benefits, Starter vs Premium; Premium users
  see hints left and next charge), hint packs sheet, one-time announcement (`plan_moved` for
  migrated subscribers with what changes for their old plan; `meet_premium` for Starter/telco).
  Bottom sheet below 768 px, centred card above.
- **`/upgrade` page removed**: the route now only finishes a PayHere return and opens the popup,
  so old links, SMS links and return URLs keep working. Every "upgrade" button opens the popup.
- **Hint packs replace extra minutes** everywhere (dashboard, account, history, roadmap, call,
  common popup, `?popup=get-extra-time` deep link → hint packs).
- **Hints spent on the server** in the call screen (`/v1/hints/use` when a new hint is opened).
- **Unlimited minutes in the UI**: `useUserStats().isUnlimited`; sidebar, dashboard, roadmap and
  account show "Unlimited" and hints left instead of "time expired".
- **Onboarding personalized plan**: one Premium card from server prices (`premium-intro` when the
  offer applies, else `premium`), no "See more Plans".
- **Account**: plan card shows Talk Time Unlimited, Hints Left, next charge amount; "Buy More
  Hints" replaces "Get Extra Time"; "Switch to Basic" removed.
- **Trial-ended modal** sells Premium through the popup (no more 3-month LKR 8,640 checkout).
- **Admin `/admin/plans` (Plans & Hints)**: edit Premium name, price, intro price, intro months,
  hints per month (confirm dialog spells out who is affected); hint packs add / edit / hide /
  delete; recent changes from the audit log. Sidebar entry under Billing & Payments.
- **Admin Subscriptions**: the top-ups tab shows hint pack orders and per-pack sales (backend
  list and counts now include `hint_topup`), old minute packs shown as one summary card.

## Verification
- `npx tsc --noEmit` (frontend): no errors. Backend `tsc -p tsconfig.build.json`: no errors.
- Lint: no new lint errors in touched files compared with HEAD (repo has many pre-existing).
- Not run in a browser by me (project rule: no Playwright). Manual check list is in the reply /
  below.

## Local check (no payments, no database writes)
Start the web app (`npx expo start --web`) and open, on localhost only:
`/dashboard?previewPopup=<name>` with name = `premium`, `premium_active`, `premium_daily_limit`,
`hints`, `hints_limit`, `plan_moved`, `plan_moved_pro`, `plan_moved_3m`, `meet_premium`.
Preview uses sample data; buy buttons do not charge.

## Risks
- A Premium price change in admin applies to every subscriber's **next renewal**.
- Local backend `.env` points at production: running it before migration 032 breaks
  `/v1/billing/me` and hints for that local run; running it after writes to production.
