-- Turn on Row Level Security for the public tables that still had it off.
--
-- Only the backend touches these tables, with the service-role key, which is not
-- subject to RLS. No policies are added on purpose: with RLS on and no policy, the
-- public (anon / publishable) key the app ships with can no longer read or write
-- them. Same pattern as notification_*, phone_verifications and plan_config.
--
-- Safe to run more than once.

ALTER TABLE IF EXISTS public.onboarding_events   ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.promotion_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.promotion_claims    ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_complaints     ENABLE ROW LEVEL SECURITY;

-- Check (should return no rows):
-- SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity;
