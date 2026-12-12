-- 033: Notifications foundations (push devices, preferences, send log, kill switch).
--
-- * notification_devices: one row per push token (web, android, ios). A token belongs to one
--   learner at a time: when another learner logs in on the same browser, the backend moves it.
-- * notification_preferences: on/off per category. Reminders and progress are on by default;
--   offers are OFF by default and turned on only with a consent record (Apple 4.5.4, PDPA).
-- * notification_log: every send attempt, including skips ('skipped:<reason>'), with opened /
--   clicked / converted times. Used for caps, back-off, the holdout comparison and reporting.
-- * notification_settings: one row ('global') with the admin kill switch for non-transactional
--   sends.
--
-- All tables are reachable only by the service role (RLS on, no policies). Rows are removed
-- automatically when the learner's profile is deleted.
--
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that uses it.

-- ── notification_devices ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_devices (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform      TEXT        NOT NULL CHECK (platform IN ('web', 'android', 'ios')),
  token         TEXT        NOT NULL UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_devices_user_idx ON public.notification_devices (user_id);

-- ── notification_preferences ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id                UUID        PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  reminders              BOOLEAN     NOT NULL DEFAULT true,
  progress               BOOLEAN     NOT NULL DEFAULT true,
  offers                 BOOLEAN     NOT NULL DEFAULT false,
  reminder_hour          SMALLINT    NULL CHECK (reminder_hour BETWEEN 0 AND 23),
  offers_consent_at      TIMESTAMPTZ NULL,
  offers_consent_source  TEXT        NULL,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── notification_log ───────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_log (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type          TEXT        NOT NULL,
  category      TEXT        NOT NULL CHECK (category IN ('transactional', 'reminders', 'progress', 'offers')),
  channel       TEXT        NOT NULL DEFAULT 'push' CHECK (channel IN ('push', 'sms', 'in_app')),
  status        TEXT        NOT NULL,
  device_count  INTEGER     NOT NULL DEFAULT 0,
  holdout       BOOLEAN     NOT NULL DEFAULT false,
  sent_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  opened_at     TIMESTAMPTZ NULL,
  clicked_at    TIMESTAMPTZ NULL,
  converted_at  TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS notification_log_user_sent_idx ON public.notification_log (user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS notification_log_user_type_sent_idx ON public.notification_log (user_id, type, sent_at DESC);

-- ── notification_settings ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_settings (
  id           TEXT        PRIMARY KEY,
  kill_switch  BOOLEAN     NOT NULL DEFAULT false,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   TEXT        NULL
);
INSERT INTO public.notification_settings (id) VALUES ('global') ON CONFLICT (id) DO NOTHING;

-- ── Access: service role only ──────────────────────────────────────────────────────────────
ALTER TABLE public.notification_devices     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_log         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_settings    ENABLE ROW LEVEL SECURITY;
