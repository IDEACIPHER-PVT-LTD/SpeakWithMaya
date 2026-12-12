-- 036: Send each scheduled notification once.
--
-- The scheduler gives every automatic notification a dedupe_key (for example
-- 'daily_reminder:2026-12-12'). The unique index makes the database refuse a second log row
-- with the same learner, type and key, so a push goes out once even when two servers (or a
-- local backend pointed at this database) run the same job at the same time.
-- Rows without a key (test pushes, transactional messages) are not affected.
--
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that uses it.

ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS dedupe_key TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS notification_log_dedupe_idx
  ON public.notification_log (user_id, type, dedupe_key)
  WHERE dedupe_key IS NOT NULL;
