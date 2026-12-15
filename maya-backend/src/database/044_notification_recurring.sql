-- 044: the admin's own automatic messages (Admin › Notifications).
-- notification_admin_recurring: Sinhala and English text sent daily, weekly (weekday 0 Sunday … 6)
--   or monthly (day 1–28) at a whole hour from 8 to 20, Colombo time, to a group of learners.
--   last_run_on is the Colombo date of the last run; one UPDATE claims a day, so two servers
--   never send the same run. Each run is an ordinary custom send (notification_admin_sends).
-- notification_admin_sends.recurring_id: which automatic message made the send (null: sent by hand).
-- RLS on with no policies: only the backend (service-role key) reads and writes.
-- Safe to re-run. Run in the Supabase SQL editor AFTER 043 and BEFORE deploying the backend.

CREATE TABLE IF NOT EXISTS public.notification_admin_recurring (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT        NOT NULL,
  si_title     TEXT        NOT NULL,
  si_body      TEXT        NOT NULL,
  en_title     TEXT        NOT NULL,
  en_body      TEXT        NOT NULL,
  link         TEXT        NULL,
  kind         TEXT        NOT NULL CHECK (kind IN ('news', 'offer')),
  audience     JSONB       NOT NULL,
  frequency    TEXT        NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  hour         INT         NOT NULL CHECK (hour BETWEEN 8 AND 20),
  weekday      INT         NULL CHECK (weekday BETWEEN 0 AND 6),
  month_day    INT         NULL CHECK (month_day BETWEEN 1 AND 28),
  enabled      BOOLEAN     NOT NULL DEFAULT true,
  last_run_on  DATE        NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   TEXT        NULL,
  CONSTRAINT notification_admin_recurring_weekly CHECK ((frequency = 'weekly') = (weekday IS NOT NULL)),
  CONSTRAINT notification_admin_recurring_monthly CHECK ((frequency = 'monthly') = (month_day IS NOT NULL))
);

ALTER TABLE public.notification_admin_sends
  ADD COLUMN IF NOT EXISTS recurring_id UUID NULL REFERENCES public.notification_admin_recurring(id) ON DELETE SET NULL;

ALTER TABLE public.notification_admin_recurring ENABLE ROW LEVEL SECURITY;
