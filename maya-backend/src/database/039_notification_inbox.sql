-- 039: In-app notification inbox (notifications Phase 3, Part A).
-- One row per in-app message: shown in the bell for 30 days, and on Home (strip / For-you card)
-- or as a toast depending on `surface`. 'urgent' rows cannot be dismissed; they leave when
-- resolved_at is set or they expire. log_id links to the notification_log row of the same send,
-- so opening the push marks the inbox item read. The scheduler deletes rows older than 30 days.
-- RLS on with no policies: only the backend (service-role key) reads and writes it, as in 035.
-- Safe to re-run. Run in the Supabase SQL editor AFTER 035-038 and BEFORE deploying the backend.

CREATE TABLE IF NOT EXISTS public.notification_inbox (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID        NOT NULL,
  type         TEXT        NOT NULL,
  category     TEXT        NOT NULL,
  surface      TEXT        NOT NULL CHECK (surface IN ('urgent', 'foryou', 'toast', 'bell')),
  priority     INT         NOT NULL DEFAULT 0,
  title        TEXT        NOT NULL,
  body         TEXT        NOT NULL,
  cta          TEXT        NULL,
  action       JSONB       NULL,
  group_key    TEXT        NOT NULL,
  log_id       UUID        NULL,
  payload      JSONB       NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NULL,
  read_at      TIMESTAMPTZ NULL,
  dismissed_at TIMESTAMPTZ NULL,
  resolved_at  TIMESTAMPTZ NULL,
  dedupe_key   TEXT        NULL
);

-- One item per (learner, dedupe key): a retried scheduler run never adds the same message twice.
ALTER TABLE public.notification_inbox ADD COLUMN IF NOT EXISTS dedupe_key TEXT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS notification_inbox_dedupe_idx
  ON public.notification_inbox (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS notification_inbox_user_created_idx
  ON public.notification_inbox (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notification_inbox_log_idx
  ON public.notification_inbox (log_id)
  WHERE log_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_inbox_created_idx
  ON public.notification_inbox (created_at);

ALTER TABLE public.notification_inbox ENABLE ROW LEVEL SECURITY;
