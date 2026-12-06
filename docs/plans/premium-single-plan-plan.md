# Premium-only plan + hint packs (agreed 2026-12-06)

## Decisions (user)
- Paid plans: only **Premium**. Free plan: **Starter** (incl. telco daily subscribers, unchanged).
- Premium = **truly unlimited minutes** (still 30 min per call, one call at a time) + **50 hints per billing month**.
- Price: LKR 3,600 / month. **Intro offer**: LKR 2,880 / month (20% off) for the first 3 monthly charges, only when bought
  from the onboarding personalized-plan screen (and the one-time "new plan" announcement to non-buyers), once per user.
  Billed monthly. No more 3-month upfront plan.
- Existing subscribers:
  - basic (3600/mo) -> Premium now, renews at 3600.
  - pro (5400) / premium (7200) monthly -> Premium now, next renewal charges 3600.
  - 3-months-pro (8640 paid upfront) -> Premium now until current period end, then 3600 / month.
  - telco / starter -> unchanged.
- `/upgrade` page removed -> **Premium popup sheet** (own modern design, no design file needed).
- Extra-minute top-ups -> **hint packs** (default 20 / LKR 300, 60 / LKR 750, 150 / LKR 1,500; admin editable).
- Starter hints: 2 per call (unchanged), now enforced on the server.
- Admin can edit: Premium price, intro price, intro months, hints per month; hint packs CRUD.
- Announcements:
  - Migrated payers: one-time "Your plan moved to Premium" modal (old plan -> new benefits, what the next charge is and when).
  - Starter / telco / never-bought users: one-time marketing "Meet Premium" modal with the intro offer.

## Phases
1. DB (`plan_config`, `hint_packages`, hint balances on profiles, `intro_cycles_remaining`, orders CHECK fix) + `PlanCatalogService`.
2. Billing rules: checkout ids `premium` / `premium-intro`, renewal amount logic, hints reset, unlimited minutes, server hint enforcement, hint-pack purchase.
3. Migration script for existing subscribers (dry-run then `--apply`).
4. Frontend: PremiumSheet, personalized-plan single card, hint packs popup, account screen, announcements.
5. Admin: plan-config + hint-packages endpoints and "Plans & Hints" page.
6. Tests (>= 85%, fake gateways, no Playwright, never against prod DB) + gate report.
