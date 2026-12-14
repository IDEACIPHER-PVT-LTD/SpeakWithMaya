-- 046: "Also send by email" for messages sent from Admin › Notifications.
--
-- * notification_admin_sends.email / notification_admin_recurring.email: the message (or each run of
--   a scheduled one) is also emailed to every learner, news from newsletter@, offers from marketing@.
-- * email_unsubscribes: a third category, 'news' (news and offer emails), so a learner can stop
--   those and keep weekly reports and reminders.
--
-- Safe to re-run. Requires 041, 042, 044. Run BEFORE deploying the backend that uses it: until
-- then sends can't be saved (unknown column).

ALTER TABLE public.notification_admin_sends     ADD COLUMN IF NOT EXISTS email BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.notification_admin_recurring ADD COLUMN IF NOT EXISTS email BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.email_unsubscribes DROP CONSTRAINT IF EXISTS email_unsubscribes_category_check;
ALTER TABLE public.email_unsubscribes
  ADD CONSTRAINT email_unsubscribes_category_check CHECK (category IN ('progress', 'reminders', 'news'));
