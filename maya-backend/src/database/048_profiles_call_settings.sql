-- Store per-account in-call preferences (speaking speed, subtitles, mic sensitivity, sound effects)
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS call_settings jsonb DEFAULT '{}'::jsonb;
