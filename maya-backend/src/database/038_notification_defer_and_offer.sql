-- 038: Held notifications and in-app offer dismissals (notifications Phase 2 alignment).
-- * send_after / expires_at / payload: a notification that falls in quiet hours (21:00-08:00
--   Asia/Colombo) is stored with status 'deferred' and sent at 08:00 unless it has expired.
--   payload holds the message and its cool-down so the 08:00 run can send it as built.
-- * dismissed_at: when the learner closed an in-app message (the after-call Premium offer)
--   without acting on it. Three in a row pause the offer for 14 days.
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that uses it.

ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS send_after   TIMESTAMPTZ NULL;
ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS expires_at   TIMESTAMPTZ NULL;
ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS payload      JSONB       NULL;
ALTER TABLE public.notification_log ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS notification_log_deferred_idx
  ON public.notification_log (send_after)
  WHERE status = 'deferred';
