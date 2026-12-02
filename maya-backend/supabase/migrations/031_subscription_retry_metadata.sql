-- Production retry & failure tracking metadata for PayHere recurring subscriptions
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_failure_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_subscriptions_past_due_retry
  ON public.subscriptions (status, next_retry_at)
  WHERE status = 'PAST_DUE';
