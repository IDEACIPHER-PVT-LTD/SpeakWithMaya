-- 041: Email address state (notifications Phase 3, Part C2).
-- profiles.email_confirmed_at: set when the learner opens the confirm link from the welcome email.
--   Marketing email (weekly report, a week away, something new) only goes to confirmed addresses.
-- profiles.email_bounced_at: set from Resend's bounce webhook; no email of any kind goes to it.
--   Both are cleared when the learner changes their address.
-- email_unsubscribes: one row per learner and category ('progress' = weekly report,
--   'reminders' = a week away / something new). Billing email cannot be unsubscribed.
-- Confirm and unsubscribe links are HMAC-signed tokens, so no token is stored.
-- RLS on with no policies: only the backend (service-role key) reads and writes, as in 035.
-- Safe to re-run. Run in the Supabase SQL editor AFTER 040 and BEFORE deploying the backend.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS email_bounced_at   TIMESTAMPTZ NULL;

CREATE TABLE IF NOT EXISTS public.email_unsubscribes (
  user_id    UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category   TEXT        NOT NULL CHECK (category IN ('progress', 'reminders')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, category)
);

ALTER TABLE public.email_unsubscribes ENABLE ROW LEVEL SECURITY;
