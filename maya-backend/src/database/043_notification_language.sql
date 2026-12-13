-- 043: message language (Admin › Notifications).
-- notification_settings.language_mode: which language learners get push and in-app messages in.
--   'si' Sinhala for everyone (the launch default), 'en' English for everyone,
--   'country' Sri Lankan phone numbers (+94) get Sinhala, everyone else English. Emails are not affected.
-- notification_admin_sends: a custom message now has a Sinhala text (title/body, as before) and an
--   English one (en_title/en_body). At least one is set; each learner gets theirs, or the other one.
-- Safe to re-run. Run in the Supabase SQL editor AFTER 042 and BEFORE deploying the backend.
-- Until it runs, the backend reads the language as Sinhala.

ALTER TABLE public.notification_settings
  ADD COLUMN IF NOT EXISTS language_mode TEXT NOT NULL DEFAULT 'si';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_settings_language_mode_check') THEN
    ALTER TABLE public.notification_settings
      ADD CONSTRAINT notification_settings_language_mode_check CHECK (language_mode IN ('si', 'en', 'country'));
  END IF;
END $$;

ALTER TABLE public.notification_admin_sends
  ALTER COLUMN title DROP NOT NULL,
  ALTER COLUMN body DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS en_title TEXT NULL,
  ADD COLUMN IF NOT EXISTS en_body TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notification_admin_sends_has_text') THEN
    ALTER TABLE public.notification_admin_sends
      ADD CONSTRAINT notification_admin_sends_has_text
      CHECK ((title IS NOT NULL AND body IS NOT NULL) OR (en_title IS NOT NULL AND en_body IS NOT NULL));
  END IF;
END $$;
