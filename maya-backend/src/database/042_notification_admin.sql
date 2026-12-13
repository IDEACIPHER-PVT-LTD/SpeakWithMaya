-- 042: Admin › Notifications.
-- notification_texts: the admin's version of an automatic message (push and in-app text, not email).
--   One row per message key (e.g. 'streak_milestone', 'daily_reminder'). No row = the text in the code.
--   si_* is the Sinhala text (push and in-app); en_* the English push, only for messages that have one.
--   {name} placeholders are filled from the learner's data when the message is sent.
--   enabled = false stops the message (billing messages can't be turned off; the backend enforces it).
-- notification_admin_sends: one row per custom message an admin sent, for the history list.
--   Each learner's push and in-app row in notification_log has dedupe_key 'custom:<id>'.
-- RLS on with no policies: only the backend (service-role key) reads and writes, as in 035.
-- Safe to re-run. Run in the Supabase SQL editor AFTER 041 and BEFORE deploying the backend.

CREATE TABLE IF NOT EXISTS public.notification_texts (
  key         TEXT        PRIMARY KEY,
  enabled     BOOLEAN     NOT NULL DEFAULT true,
  si_title    TEXT        NULL,
  si_body     TEXT        NULL,
  en_title    TEXT        NULL,
  en_body     TEXT        NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT        NULL
);

CREATE TABLE IF NOT EXISTS public.notification_admin_sends (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT        NOT NULL,
  body        TEXT        NOT NULL,
  link        TEXT        NULL,
  kind        TEXT        NOT NULL CHECK (kind IN ('news', 'offer')),
  audience    JSONB       NOT NULL,
  learners    INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  TEXT        NULL
);
CREATE INDEX IF NOT EXISTS notification_admin_sends_created_idx ON public.notification_admin_sends (created_at DESC);

CREATE INDEX IF NOT EXISTS notification_log_admin_custom_idx ON public.notification_log (dedupe_key) WHERE type = 'admin_custom';

ALTER TABLE public.notification_texts       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_admin_sends ENABLE ROW LEVEL SECURITY;
