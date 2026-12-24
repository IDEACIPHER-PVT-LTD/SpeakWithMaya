-- 049: Keep money records, and a record of the deletion itself, when a learner's account is deleted.
--
-- Before this, deleting a profile deleted everything tied to it (ON DELETE CASCADE, and
-- AuthService.deleteUser also deleted orders and usage_ledger itself). The admin dashboard lost every
-- charge, failure and receipt of that learner, including money actually received, and nothing but a
-- server log line (gone at the next deploy) showed that the account had been deleted.
--
-- After this, deleting a profile:
--   * keeps its ORDERS: user_id is set to null, learner_deleted_at is stamped, and personal data is
--     removed from the stored gateway payload (card holder name, card number and expiry, saved-card
--     tokens, the learner id PayHere echoes back in custom_1, any contact or device details).
--     Amount, date, order id, PayHere payment id, plan, status, payment method and the failure
--     reason stay. The dashboard shows these rows as "Deleted learner".
--   * keeps its INVOICES the same way (user_id null, learner_deleted_at stamped, card_last4 removed).
--   * keeps its USAGE_LEDGER rows (call cost in tokens and LKR, no personal data): user_id and
--     session_id are set to null, so past cost reports do not change.
--   * writes one ACCOUNT_DELETIONS row: when, the deleted account's id, its plan, and how many orders
--     and invoices were kept. The backend then fills in who asked (learner or admin) and which paid
--     or telco subscription it stopped. A deletion made outside the backend (e.g. Supabase Studio)
--     stays requested_by = 'unknown'.
--
-- The trigger covers every way a profile is deleted (the app, the admin dashboard, Supabase Studio).
--
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that stops deleting
-- orders and usage_ledger itself (deploying first is also safe: those rows are then still removed by
-- the old cascades, as today).

-- 1. Orders outlive their learner.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS learner_deleted_at timestamptz;
ALTER TABLE public.orders ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_user_id_fkey;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 2. Invoices outlive their learner.
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS learner_deleted_at timestamptz;
ALTER TABLE public.invoices ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_user_id_fkey;
ALTER TABLE public.invoices
  ADD CONSTRAINT invoices_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 3. Call costs outlive their learner and their call.
ALTER TABLE public.usage_ledger ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.usage_ledger DROP CONSTRAINT IF EXISTS usage_ledger_user_id_fkey;
ALTER TABLE public.usage_ledger
  ADD CONSTRAINT usage_ledger_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.usage_ledger ALTER COLUMN session_id DROP NOT NULL;
ALTER TABLE public.usage_ledger DROP CONSTRAINT IF EXISTS usage_ledger_session_id_fkey;
ALTER TABLE public.usage_ledger
  ADD CONSTRAINT usage_ledger_session_id_fkey
  FOREIGN KEY (session_id) REFERENCES public.sessions(id) ON DELETE SET NULL;

-- 4. One row per deleted account: proof that, and when, it was deleted.
CREATE TABLE IF NOT EXISTS public.account_deletions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,                 -- the deleted account's id (no foreign key: the account is gone)
  deleted_at timestamptz NOT NULL DEFAULT now(),
  requested_by text NOT NULL DEFAULT 'unknown'
    CHECK (requested_by IN ('learner', 'admin', 'unknown')),
  plan_tier text,
  plan_status text,
  paid_subscription_cancelled boolean,
  telco_subscription_cancelled boolean,
  orders_kept integer NOT NULL DEFAULT 0,
  invoices_kept integer NOT NULL DEFAULT 0,
  note text
);
CREATE INDEX IF NOT EXISTS account_deletions_user_id_idx ON public.account_deletions (user_id);
CREATE INDEX IF NOT EXISTS account_deletions_deleted_at_idx ON public.account_deletions (deleted_at DESC);
-- Backend (service role) only: RLS on, no policies.
ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;

-- 5. Personal data inside a stored gateway payload, removed at any depth.
CREATE OR REPLACE FUNCTION public.jsonb_strip_personal_keys(j jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  personal CONSTANT text[] := ARRAY[
    'customer_token', 'card_token', 'authorization_token',
    'card_no', 'card_holder_name', 'card_expiry', 'card_masked', 'cardMasked',
    'custom_1',
    'email', 'phone', 'phone_number', 'first_name', 'last_name', 'address', 'city',
    'clientIp', 'client_ip', 'userAgent', 'user_agent', 'ip'
  ];
  result jsonb;
BEGIN
  IF j IS NULL THEN
    RETURN NULL;
  ELSIF jsonb_typeof(j) = 'object' THEN
    SELECT COALESCE(jsonb_object_agg(e.key, public.jsonb_strip_personal_keys(e.value)), '{}'::jsonb)
      INTO result
      FROM jsonb_each(j) AS e
     WHERE NOT (e.key = ANY (personal));
    RETURN result;
  ELSIF jsonb_typeof(j) = 'array' THEN
    SELECT COALESCE(jsonb_agg(public.jsonb_strip_personal_keys(e.value)), '[]'::jsonb)
      INTO result
      FROM jsonb_array_elements(j) AS e;
    RETURN result;
  END IF;
  RETURN j;
END
$$;

-- 6. Just before a profile row goes: anonymise its orders and invoices and record the deletion.
--    The foreign keys then set user_id (and usage_ledger.session_id) to null.
DROP TRIGGER IF EXISTS anonymize_orders_before_profile_delete ON public.profiles;
DROP FUNCTION IF EXISTS public.anonymize_orders_before_profile_delete();

CREATE OR REPLACE FUNCTION public.keep_records_before_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n_orders integer;
  n_invoices integer;
BEGIN
  UPDATE public.orders
     SET raw_payload = public.jsonb_strip_personal_keys(raw_payload),
         learner_deleted_at = COALESCE(learner_deleted_at, now())
   WHERE user_id = OLD.id;
  GET DIAGNOSTICS n_orders = ROW_COUNT;

  UPDATE public.invoices
     SET card_last4 = NULL,
         learner_deleted_at = COALESCE(learner_deleted_at, now())
   WHERE user_id = OLD.id;
  GET DIAGNOSTICS n_invoices = ROW_COUNT;

  INSERT INTO public.account_deletions (user_id, plan_tier, plan_status, orders_kept, invoices_kept)
  VALUES (OLD.id, OLD.plan_tier, OLD.plan_status, n_orders, n_invoices);

  RETURN OLD;
END
$$;

DROP TRIGGER IF EXISTS keep_records_before_profile_delete ON public.profiles;
CREATE TRIGGER keep_records_before_profile_delete
  BEFORE DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.keep_records_before_profile_delete();

-- 7. The backend (service_role) completes the deletion record; the API roles get nothing.
--    Neither function is for the API.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public.account_deletions TO service_role;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.jsonb_strip_personal_keys(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.keep_records_before_profile_delete() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.jsonb_strip_personal_keys(jsonb) FROM anon;
    REVOKE ALL ON FUNCTION public.keep_records_before_profile_delete() FROM anon;
    REVOKE ALL ON TABLE public.account_deletions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.jsonb_strip_personal_keys(jsonb) FROM authenticated;
    REVOKE ALL ON FUNCTION public.keep_records_before_profile_delete() FROM authenticated;
    REVOKE ALL ON TABLE public.account_deletions FROM authenticated;
  END IF;
END $$;
