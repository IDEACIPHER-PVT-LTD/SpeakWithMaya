-- 050: One-time offers stay one-time after an account is deleted.
--
-- Before deleting an account, the backend writes one row per one-time offer that phone number has
-- used (the intro price, each promotion / Pro Pass code). A new account on the same number is then
-- not offered them again. See src/billing/offer-markers.ts.
--
-- phone_hash is HMAC-SHA256 of the normalised number with OFFER_MARKER_SECRET, a key that lives only
-- in the backend's environment. The table holds no phone number, name or account id, and a copy of
-- the database alone cannot be turned back into numbers by trying every number.
--
-- Safe to re-run. Run in the Supabase SQL editor before deploying the backend that uses it
-- (deploying first is also safe: the backend logs a warning and offers behave as before).

CREATE TABLE IF NOT EXISTS public.offer_usage_markers (
  phone_hash text NOT NULL CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  offer text NOT NULL CHECK (offer = 'intro_offer' OR offer LIKE 'promo:%'),
  first_used_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (phone_hash, offer)
);

-- Backend (service role) only: RLS on, no policies, no API grants.
ALTER TABLE public.offer_usage_markers ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.offer_usage_markers FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.offer_usage_markers FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT ON TABLE public.offer_usage_markers TO service_role;
  END IF;
END $$;
