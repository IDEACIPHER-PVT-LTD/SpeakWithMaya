-- 037: App version on each push device (e.g. '1.0.3'), sent by the app when it registers.
-- Shows which phones run an older build that lacks a newer notification type.
-- Safe to re-run. Run in the Supabase SQL editor BEFORE deploying the backend that uses it.

ALTER TABLE public.notification_devices ADD COLUMN IF NOT EXISTS app_version TEXT NULL;
