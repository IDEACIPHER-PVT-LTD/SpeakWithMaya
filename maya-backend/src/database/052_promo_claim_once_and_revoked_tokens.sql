-- 052: one claim per learner per promotion, enforced by the database, and logouts that survive a restart.
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS uq_promotion_claims_user_promo
  ON public.promotion_claims (user_id, promo_code);

-- SHA-256 of logged-out access tokens, kept until the token would have expired anyway
CREATE TABLE IF NOT EXISTS public.revoked_tokens (
  token_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON public.revoked_tokens (expires_at);
ALTER TABLE public.revoked_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.revoked_tokens FROM anon, authenticated;
GRANT ALL ON public.revoked_tokens TO service_role;

-- Postgres lets everyone call a new function unless this default is removed (051 only covered existing ones)
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;

COMMIT;
