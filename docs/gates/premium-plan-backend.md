# Gate: Premium-only plan + hint packs — backend (Phases 1–3 + admin API)

Plan: `docs/plans/premium-single-plan-plan.md`. Date: 2026-12-06.

## Done
- **DB** `maya-backend/src/database/032_premium_plan_and_hint_packs.sql` (safe to re-run):
  `plan_config` (Premium 3600, intro 2880 × 3, 50 hints, `announcement_cutoff`), `hint_packages`
  (20/300, 60/750, 150/1500), `plan_config_audit`, profile hint balances + `intro_offer_used_at` +
  `migrated_from_plan` + `plan_announcement_seen_at`, `subscriptions.intro_cycles_remaining`,
  order hint columns, drops the `orders` CHECKs that silently rejected `topup_minutes` /
  `subscription_upgrade` / `expired`, RPCs `consume_hint` and `add_addon_hints` (service_role only).
- **One source of prices**: `src/billing/plan-rules.ts` (pure, tested) + `PlanCatalogService`
  (DB, 60 s cache, defaults if tables missing). All hard-coded 3600/5400/7200/8640 plan logic in
  checkout, webhook, saved-card charge, retry, renewals and recovery now goes through it.
- **Billing**: `premium` / `premium-intro` (intro only once, server-checked; price stored on the
  pending order so the webhook charges what the learner saw). Renewals: intro months then full
  price, monthly. Old ids `basic`/`pro`/`3-months-pro` from old app builds buy Premium at full price.
  Extra-minute packs are rejected. Hint packs bought via checkout or saved card.
- **Unlimited minutes** for paying Premium (any paid tier, active or cancelled-in-period) in
  `createSessionToken`, live gateway and minute deduction. Trials keep limited minutes.
- **Hints enforced on the server**: `POST /v1/hints/use` (auth). Premium: monthly then bought;
  Starter: 2 free per call then bought; intro call and trials free; re-opening a hint is free.
- **Endpoints**: `GET /v1/billing/me`, `POST /v1/billing/announcement-seen`, admin
  `GET /v1/admin/billing/catalog`, `PUT /v1/admin/billing/premium`,
  `POST|PUT|DELETE /v1/admin/billing/hint-packages[/:id]` (AdminGuard, audited).
  `GET /v1/plans` now returns Starter + Premium + hint packs.
- **Migration script** `maya-backend/scripts/migrate-to-premium.mjs` (dry run by default, `--apply`).

## Verification
- `npx tsc --noEmit`: no errors outside pre-existing spec-file errors.
- `npx vitest run --maxWorkers=2`: 42 files, 265 tests passed (new: `billing/plan-rules.spec.ts`,
  `sessions/hint-spend.spec.ts`). Default worker count runs out of memory on this machine.
- Not run against any database (local `.env` points at production).

## Deploy order
1. Run 032 in the Supabase SQL editor.
2. Deploy backend.
3. `node scripts/migrate-to-premium.mjs` (dry run), review, then `--apply`.
4. Deploy frontend (Phase 4–5, not done yet).

## Known limits / risks
- Checked production 2026-12-06 (read-only): 8 subscriptions, all ACTIVE with a saved-card token
  and no PayHere-managed id (4 basic monthly, 4 pro 3-month). No PayHere-managed recurring plans.
  3 more paid-tier profiles are test accounts (allowance >= 9000); the script skips them.
- Unlimited minutes: no cap other than 30 min per call and one call at a time (user decision).
- Admin actions are audited as `admin` (admin tokens carry no user name).
- The old app's hint button does not call `/v1/hints/use` until the frontend ships.
