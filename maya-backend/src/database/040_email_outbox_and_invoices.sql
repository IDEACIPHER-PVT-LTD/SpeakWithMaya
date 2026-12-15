-- 040: Email outbox and invoices (notifications Phase 3, Part C1: billing email).
-- email_outbox: one row per email to send. The worker sends due rows through Resend and retries
--   on rate limits or provider errors. idem_key is unique, so the same event never queues twice;
--   it is also sent to Resend as the Idempotency-Key (with "#v<key_version>" added once Resend has
--   definitely refused an earlier try, so a remembered refusal is not replayed). No address is stored here: the worker reads
--   profiles.email at send time.
-- invoices: one row per successful PayHere payment, written by the receipt sweep. invoice_no is
--   the order id. The PDF is drawn from this row when needed and never stored.
-- RLS on with no policies: only the backend (service-role key) reads and writes them, as in 035.
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend.

CREATE TABLE IF NOT EXISTS public.email_outbox (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind            TEXT        NOT NULL,
  idem_key        TEXT        NOT NULL UNIQUE,
  payload         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts        INT         NOT NULL DEFAULT 0,
  key_version     INT         NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_id     TEXT        NULL,
  last_error      TEXT        NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON public.email_outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_email_outbox_user ON public.email_outbox (user_id, created_at DESC);
ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.invoices (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID          NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  invoice_no         TEXT          NOT NULL UNIQUE,
  order_id           TEXT          NOT NULL UNIQUE,
  items              JSONB         NOT NULL,
  amount             NUMERIC(10,2) NOT NULL,
  currency           TEXT          NOT NULL DEFAULT 'LKR',
  paid_at            TIMESTAMPTZ   NOT NULL,
  card_brand         TEXT          NULL,
  card_last4         TEXT          NULL,
  payhere_payment_id TEXT          NULL,
  period_start       DATE          NULL,
  period_end         DATE          NULL,
  next_payment       DATE          NULL,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoices_user ON public.invoices (user_id, paid_at DESC);
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
