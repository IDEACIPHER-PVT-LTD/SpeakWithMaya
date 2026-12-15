-- 047: One account per email address (case and surrounding spaces ignored).
--
-- The backend already refuses an address used by another account (sign-up, profile edit, admin
-- edit). This index makes the database enforce it too.
--
-- Accounts that already shared an address before this rule are left as they are. If any exist,
-- the unique index cannot be built: a plain index is created instead (lookups stay fast) and a
-- NOTICE lists how many addresses are shared. Once those are resolved, re-run this file to add the
-- unique index.
--
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that uses it.

DO $$
DECLARE
  shared_count INTEGER;
BEGIN
  SELECT count(*) INTO shared_count
  FROM (
    SELECT lower(btrim(email))
    FROM public.profiles
    WHERE email IS NOT NULL AND btrim(email) <> ''
    GROUP BY lower(btrim(email))
    HAVING count(*) > 1
  ) AS shared;

  IF shared_count = 0 THEN
    DROP INDEX IF EXISTS public.profiles_email_lower_idx;
    CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_unique_idx
      ON public.profiles (lower(btrim(email)))
      WHERE email IS NOT NULL AND btrim(email) <> '';
  ELSE
    RAISE NOTICE '047: % email address(es) are shared by more than one account; unique index not created (the backend still blocks new duplicates).', shared_count;
    CREATE INDEX IF NOT EXISTS profiles_email_lower_idx
      ON public.profiles (lower(btrim(email)))
      WHERE email IS NOT NULL AND btrim(email) <> '';
  END IF;
END $$;
