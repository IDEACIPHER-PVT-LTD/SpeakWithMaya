-- 051: the public API roles (anon, authenticated) get no access to the app's tables.
-- The backend uses the service role, which bypasses RLS; no client reads tables directly.
-- Three "Service role ..." policies were written without TO service_role, so they applied to everyone,
-- and roadmap_levels also holds the sys_app_settings row.
BEGIN;

DROP POLICY IF EXISTS "Service role has full access to roadmap levels" ON public.roadmap_levels;
DROP POLICY IF EXISTS "Everyone can read published roadmap levels" ON public.roadmap_levels;
DROP POLICY IF EXISTS "Service role access session diagnostics" ON public.session_diagnostics;
DROP POLICY IF EXISTS "Service role has full access to user roadmap progress" ON public.user_roadmap_progress;
-- Would let a signed-in Supabase Auth user edit their own plan and minutes
DROP POLICY IF EXISTS "Users read/update own profile" ON public.profiles;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

-- Call recordings are private; the backend hands out short-lived links
UPDATE storage.buckets SET public = false WHERE id = 'session-recordings';

COMMIT;
