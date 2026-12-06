-- 032: One paid plan (Premium) + hint packs instead of extra-minute top-ups.
--
-- * plan_config: the Premium price, intro offer and hints per month. Admin-editable, read by
--   PlanCatalogService (cached 60 s). One row, id = 'premium'.
-- * hint_packages: extra hint packs learners can buy. Admin-editable.
-- * profiles: hint balances (monthly + bought), intro-offer use, plan announcement state.
-- * subscriptions: intro_cycles_remaining = how many more monthly charges use the intro price.
-- * orders: hint pack columns; the old CHECK constraints on order_type / status are dropped
--   because the code already writes values they reject ('topup_minutes', 'subscription_upgrade',
--   'expired'), which silently lost those order rows. Values are validated in the backend.
-- * plan_config_audit: who changed prices and when.
--
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that uses it.
-- The backend falls back to built-in defaults if plan_config / hint_packages are missing.

-- ── plan_config ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.plan_config (
  id                TEXT PRIMARY KEY,
  name              TEXT        NOT NULL,
  price_lkr         INTEGER     NOT NULL CHECK (price_lkr > 0),
  intro_price_lkr   INTEGER     NOT NULL CHECK (intro_price_lkr > 0),
  intro_months      INTEGER     NOT NULL DEFAULT 3 CHECK (intro_months >= 0 AND intro_months <= 24),
  hints_per_period  INTEGER     NOT NULL DEFAULT 50 CHECK (hints_per_period >= 0),
  -- Accounts created before this moment get the one-time "Meet Premium" announcement.
  announcement_cutoff TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by        TEXT
);

INSERT INTO public.plan_config (id, name, price_lkr, intro_price_lkr, intro_months, hints_per_period)
VALUES ('premium', 'Premium', 3600, 2880, 3, 50)
ON CONFLICT (id) DO NOTHING;

-- ── hint_packages ──────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hint_packages (
  id          TEXT PRIMARY KEY,
  name        TEXT        NOT NULL,
  hints       INTEGER     NOT NULL CHECK (hints > 0),
  price_lkr   INTEGER     NOT NULL CHECK (price_lkr > 0),
  active      BOOLEAN     NOT NULL DEFAULT true,
  sort_order  INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.hint_packages (id, name, hints, price_lkr, sort_order) VALUES
  ('hints-20',  'Starter Pack', 20,  300,  1),
  ('hints-60',  'Value Pack',   60,  750,  2),
  ('hints-150', 'Power Pack',   150, 1500, 3)
ON CONFLICT (id) DO NOTHING;

-- ── plan_config_audit ──────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.plan_config_audit (
  id          BIGSERIAL PRIMARY KEY,
  entity      TEXT        NOT NULL,          -- 'plan_config' | 'hint_package'
  entity_id   TEXT        NOT NULL,
  action      TEXT        NOT NULL,          -- 'update' | 'create' | 'delete'
  before      JSONB,
  after       JSONB,
  changed_by  TEXT,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- These tables are read/written only by the backend (service role). No anon/authenticated access.
ALTER TABLE public.plan_config       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hint_packages     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_config_audit ENABLE ROW LEVEL SECURITY;

-- ── profiles ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS hints_balance          INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS addon_hints_balance    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS intro_offer_used_at    TIMESTAMPTZ,
  -- Set by the one-time migration script: the plan id the learner had before Premium.
  ADD COLUMN IF NOT EXISTS migrated_from_plan     TEXT,
  -- When the learner closed the "plan moved" / "meet Premium" announcement.
  ADD COLUMN IF NOT EXISTS plan_announcement_seen_at TIMESTAMPTZ;

-- ── subscriptions ──────────────────────────────────────────────────────────────────────────
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS intro_cycles_remaining INTEGER NOT NULL DEFAULT 0;

-- ── orders ─────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS hint_package_id TEXT,
  ADD COLUMN IF NOT EXISTS hints_credited  INTEGER NOT NULL DEFAULT 0;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'orders'
      AND con.contype = 'c'
      AND (pg_get_constraintdef(con.oid) ILIKE '%order_type%'
           OR pg_get_constraintdef(con.oid) ILIKE '%status%')
  LOOP
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- ── consume_hint: atomic hint spend (monthly hints first, then bought hints) ──────────────
-- Returns {"ok": true, "source": "monthly"|"addon", "hints_balance": n, "addon_hints_balance": m}
-- or {"ok": false, ...} when none are left. EXECUTE only for service_role.
CREATE OR REPLACE FUNCTION public.consume_hint(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_monthly INTEGER;
  v_addon   INTEGER;
BEGIN
  SELECT hints_balance, addon_hints_balance INTO v_monthly, v_addon
  FROM public.profiles WHERE id = p_user_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_profile');
  END IF;

  IF COALESCE(v_monthly, 0) > 0 THEN
    UPDATE public.profiles SET hints_balance = v_monthly - 1 WHERE id = p_user_id;
    RETURN jsonb_build_object('ok', true, 'source', 'monthly',
      'hints_balance', v_monthly - 1, 'addon_hints_balance', COALESCE(v_addon, 0));
  ELSIF COALESCE(v_addon, 0) > 0 THEN
    UPDATE public.profiles SET addon_hints_balance = v_addon - 1 WHERE id = p_user_id;
    RETURN jsonb_build_object('ok', true, 'source', 'addon',
      'hints_balance', 0, 'addon_hints_balance', v_addon - 1);
  END IF;

  RETURN jsonb_build_object('ok', false, 'reason', 'no_hints',
    'hints_balance', 0, 'addon_hints_balance', 0);
END $$;

-- ── add_addon_hints: atomic credit for a bought hint pack ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.add_addon_hints(p_user_id uuid, p_hints integer)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.profiles
  SET addon_hints_balance = COALESCE(addon_hints_balance, 0) + p_hints, updated_at = now()
  WHERE id = p_user_id
  RETURNING addon_hints_balance;
$$;

REVOKE ALL ON FUNCTION public.consume_hint(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.add_addon_hints(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_hint(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.add_addon_hints(uuid, integer) TO service_role;
