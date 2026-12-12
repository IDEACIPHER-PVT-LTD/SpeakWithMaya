-- 033: Complaint replies. An admin resolves a complaint with a short reply; the learner sees it
-- once in the app (reply popup) and in Account -> My feedback, and can get an SMS heads-up.
-- All columns are nullable, so existing rows and older backends keep working.

ALTER TABLE public.user_complaints
  ADD COLUMN IF NOT EXISTS admin_reply text,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS reply_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS sms_status text,      -- 'sent' | 'failed' | 'skipped'
  ADD COLUMN IF NOT EXISTS sms_sent_at timestamptz;

-- The learner's "My feedback" list and reply popup read by user_id (index from 014 already exists).

-- Admin complaints page: same as 029, plus the reply columns in each row.
CREATE OR REPLACE FUNCTION public.admin_complaints_page(
  p_status text DEFAULT NULL,      -- NULL | 'open' | 'resolved'
  p_search text DEFAULT NULL,
  p_sort text DEFAULT 'newest',    -- 'newest' | 'oldest'
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH base AS (
    SELECT c.id, c.user_id, c.message, coalesce(c.status, 'open') AS status, c.created_at, c.updated_at,
           coalesce(pf.display_name, c.display_name) AS display_name,
           coalesce(pf.phone_number, c.phone_number) AS phone_number,
           coalesce(pf.email, c.email) AS email,
           coalesce(pf.avatar_url, c.avatar_url) AS avatar_url,
           coalesce(pf.plan_tier, c.plan_tier) AS plan_tier,
           pf.level,
           c.admin_reply, c.resolved_at, c.reply_seen_at, c.sms_status
    FROM user_complaints c
    LEFT JOIN profiles pf ON pf.id = c.user_id
  ),
  f AS (
    SELECT * FROM base
    WHERE (p_status IS NULL OR (p_status = 'resolved' AND status = 'resolved') OR (p_status = 'open' AND status <> 'resolved'))
      AND (
        coalesce(p_search, '') = ''
        OR display_name ILIKE '%' || p_search || '%'
        OR phone_number ILIKE '%' || p_search || '%'
        OR email ILIKE '%' || p_search || '%'
        OR message ILIKE '%' || p_search || '%'
      )
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'stats', (
      SELECT jsonb_build_object(
        'total', count(*),
        'open', count(*) FILTER (WHERE status <> 'resolved'),
        'resolved', count(*) FILTER (WHERE status = 'resolved'),
        'oldest_open_at', min(created_at) FILTER (WHERE status <> 'resolved')
      ) FROM base
    ),
    'rows', coalesce((
      SELECT jsonb_agg(to_jsonb(x)) FROM (
        SELECT * FROM f
        ORDER BY CASE WHEN p_sort = 'oldest' THEN created_at END ASC,
                 created_at DESC
        OFFSET greatest(p_offset, 0) LIMIT least(greatest(p_limit, 1), 100)
      ) x
    ), '[]'::jsonb)
  );
$$;

REVOKE EXECUTE ON FUNCTION public.admin_complaints_page(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_complaints_page(text, text, text, integer, integer) TO service_role;
