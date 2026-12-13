-- 045: Notification engagement numbers for the admin Analytics dashboard.
--
-- One call returns, for the last `period_days` days, how many non-transactional notifications
-- reached real learners, how many were opened (a push tapped, or an in-app message read or
-- acted on), and how many of those opens were followed by a conversation within 24 hours.
-- Also: the same per day, per channel, per message (your own messages grouped by send, or by
-- their automatic schedule), and the holdout comparison (learners held back from a message vs
-- learners who got it: how many practised within 24 hours).
--
-- Test accounts are left out with the same rules as the Analytics overview (auth.service.ts,
-- isTestProfile): registered test account ids and phones are passed in; the name, phone-prefix
-- and 9000-minute rules are applied here. Keep the two in step.
--
-- Safe to re-run. Requires 034, 036, 042, 044. Service-role only (SECURITY DEFINER).

CREATE OR REPLACE FUNCTION public.admin_notification_engagement(
  period_days integer DEFAULT 30,
  test_ids uuid[] DEFAULT '{}',
  test_phones text[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH real_users AS (
    SELECT p.id
    FROM profiles p
    CROSS JOIN LATERAL (
      SELECT regexp_replace(coalesce(p.phone_number, ''), '\D', '', 'g') AS digits,
             lower(coalesce(p.display_name, '')) AS name
    ) x
    WHERE NOT (
      p.id = ANY (test_ids)
      OR (x.digits <> '' AND x.digits = ANY (test_phones))
      OR coalesce(p.monthly_minutes_allowance, 0) >= 9000
      OR coalesce(p.minutes_balance, 0) >= 9000
      OR x.name LIKE 'test%'
      OR x.name LIKE '%test user%'
      OR x.name LIKE '%qa automation%'
      OR x.digits LIKE '94770000%'
      OR x.digits LIKE '94710000%'
    )
  ),
  logs AS (
    SELECT l.user_id, l.type, l.channel, l.holdout, l.sent_at,
           least(l.opened_at, l.clicked_at) AS opened_at,
           CASE WHEN l.type = 'admin_custom' AND l.dedupe_key LIKE 'custom:%' THEN substr(l.dedupe_key, 8) END AS send_id
    FROM notification_log l
    JOIN real_users r ON r.id = l.user_id
    WHERE l.sent_at >= now() - make_interval(days => greatest(period_days, 1))
      AND l.category <> 'transactional'
      AND (l.status IN ('sent', 'in_app', 'shown') OR l.holdout)
  ),
  scored AS (
    SELECT g.*,
           (g.opened_at IS NOT NULL AND EXISTS (
              SELECT 1 FROM sessions s
              WHERE s.user_id = g.user_id AND s.created_at >= g.opened_at AND s.created_at < g.opened_at + interval '24 hours'
           )) AS practised_after_open,
           EXISTS (
              SELECT 1 FROM sessions s
              WHERE s.user_id = g.user_id AND s.created_at >= g.sent_at AND s.created_at < g.sent_at + interval '24 hours'
           ) AS practised_24h
    FROM logs g
  ),
  keyed AS (
    SELECT sc.*,
           CASE WHEN sc.type = 'admin_custom'
                THEN coalesce('recurring:' || a.recurring_id::text, 'custom:' || a.id::text, 'admin_custom')
                ELSE sc.type END AS msg_key,
           CASE WHEN sc.type = 'admin_custom' THEN coalesce(rr.name, a.title, a.en_title) END AS msg_title
    FROM scored sc
    LEFT JOIN notification_admin_sends a ON sc.send_id IS NOT NULL AND a.id::text = sc.send_id
    LEFT JOIN notification_admin_recurring rr ON rr.id = a.recurring_id
  ),
  delivered AS (SELECT * FROM keyed WHERE NOT holdout),
  held_types AS (SELECT DISTINCT type FROM keyed WHERE holdout)
  SELECT jsonb_build_object(
    'totals', (
      SELECT jsonb_build_object(
        'sent', count(*),
        'opened', count(opened_at),
        'practised', count(*) FILTER (WHERE practised_after_open),
        'learnersReached', count(DISTINCT user_id),
        'learnersOpened', count(DISTINCT user_id) FILTER (WHERE opened_at IS NOT NULL),
        'learnersPractised', count(DISTINCT user_id) FILTER (WHERE practised_after_open)
      ) FROM delivered
    ),
    'holdout', (
      SELECT jsonb_build_object(
        'sent', count(*) FILTER (WHERE NOT holdout),
        'sentPractised', count(*) FILTER (WHERE NOT holdout AND practised_24h),
        'held', count(*) FILTER (WHERE holdout),
        'heldPractised', count(*) FILTER (WHERE holdout AND practised_24h)
      ) FROM keyed WHERE type IN (SELECT type FROM held_types)
    ),
    'daily', (
      SELECT coalesce(jsonb_agg(d ORDER BY d.day), '[]'::jsonb) FROM (
        SELECT (sent_at AT TIME ZONE 'Asia/Colombo')::date AS day,
               count(*) AS sent,
               count(opened_at) AS opened,
               count(*) FILTER (WHERE practised_after_open) AS practised
        FROM delivered GROUP BY 1
      ) d
    ),
    'byChannel', (
      SELECT coalesce(jsonb_agg(c ORDER BY c.sent DESC), '[]'::jsonb) FROM (
        SELECT channel,
               count(*) AS sent,
               count(opened_at) AS opened,
               count(*) FILTER (WHERE practised_after_open) AS practised
        FROM delivered GROUP BY 1
      ) c
    ),
    'byMessage', (
      SELECT coalesce(jsonb_agg(m ORDER BY m.sent DESC), '[]'::jsonb) FROM (
        SELECT msg_key AS key,
               min(type) AS type,
               max(msg_title) AS title,
               count(*) AS sent,
               count(opened_at) AS opened,
               count(*) FILTER (WHERE practised_after_open) AS practised,
               count(DISTINCT user_id) AS "learnersReached",
               count(DISTINCT user_id) FILTER (WHERE opened_at IS NOT NULL) AS "learnersOpened",
               count(DISTINCT user_id) FILTER (WHERE practised_after_open) AS "learnersPractised"
        FROM delivered GROUP BY 1
      ) m
    )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.admin_notification_engagement(integer, uuid[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notification_engagement(integer, uuid[], text[]) TO service_role;
