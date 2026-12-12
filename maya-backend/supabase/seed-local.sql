-- LOCAL ONLY seed (applied by scripts/local-db.sh reset). Never run in production.
-- Two test learners who sign in without an SMS code (app "test accounts"):
--   077 000 0001  Starter (5 minutes a day)
--   077 000 0002  Premium
INSERT INTO public.roadmap_levels (id, level_number, title, is_published, canonical_content)
VALUES (
  'sys_app_settings', 9999, 'APP_SYSTEM_SETTINGS', false,
  '{"testAccounts":[
     {"id":"local-starter","name":"Local Starter","phoneNumber":"+94770000001","plan":"starter","minutesBalance":5,"createdAt":"2026-12-12T00:00:00.000Z"},
     {"id":"local-premium","name":"Local Premium","phoneNumber":"+94770000002","plan":"premium","minutesBalance":9999,"createdAt":"2026-12-12T00:00:00.000Z"}
   ]}'
)
ON CONFLICT (id) DO UPDATE SET canonical_content = EXCLUDED.canonical_content;
