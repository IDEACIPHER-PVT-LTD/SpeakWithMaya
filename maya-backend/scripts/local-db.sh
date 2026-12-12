#!/usr/bin/env bash
# Local Supabase for development and testing (never production).
#
#   scripts/local-db.sh start   start the local stack (Docker / OrbStack must be running)
#   scripts/local-db.sh reset   wipe the local database and rebuild it from src/database/*.sql
#   scripts/local-db.sh stop    stop the local stack
#   scripts/local-db.sh env     print the values for .env.localdb (URL + local keys; local only)
#
# The schema comes from the same SQL files we run by hand in production, in the order below.
# No production data is copied.
set -euo pipefail
cd "$(dirname "$0")/.."

DB_CONTAINER="supabase_db_maya-backend"
SKIP="realtime,imgproxy,edge-runtime,logflare,vector,supavisor,mailpit"

# Base files (no number) first, then the numbered migrations in order.
schema_files() {
  echo src/database/000_full_production_setup.sql
  echo src/database/schema.sql
  echo src/database/create_roadmap_levels.sql
  echo src/database/create_user_roadmap_progress.sql
  echo src/database/add_session_feedback_columns.sql
  for f in $(ls src/database/[0-9][0-9][0-9]_*.sql | sort); do
    case "$f" in */000_*) continue ;; esac
    echo "$f"
    if [[ "$f" == */031_* ]]; then echo supabase/migrations/031_subscription_retry_metadata.sql; fi
  done
}

psql_local() { docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

case "${1:-}" in
  start) supabase start -x "$SKIP" ;;
  stop) supabase stop ;;
  reset)
    docker inspect "$DB_CONTAINER" >/dev/null 2>&1 || { echo "Local Supabase is not running: scripts/local-db.sh start" >&2; exit 1; }
    echo "Wiping the LOCAL public schema..."
    psql_local -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres, anon, authenticated, service_role; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;"
    psql_local -c "DELETE FROM auth.users;" || true
    # The base files overlap (they were run by hand at different times), so "already exists" errors
    # are expected and ignored; any other error stops the rebuild.
    for f in $(schema_files); do
      printf '  %s\n' "$f"
      errs="$(docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -q -v ON_ERROR_STOP=0 < "$f" 2>&1 >/dev/null | grep -E '^(psql:.*)?ERROR' | grep -v 'already exists' || true)"
      if [ -n "$errs" ]; then echo "FAILED in $f:" >&2; echo "$errs" >&2; exit 1; fi
    done
    echo "  supabase/seed-local.sql"
    psql_local < supabase/seed-local.sql
    psql_local -c "NOTIFY pgrst, 'reload schema';"
    echo "Local database rebuilt."
    ;;
  env)
    supabase status -o env | grep -E '^(API_URL|SERVICE_ROLE_KEY|SECRET_KEY|ANON_KEY|PUBLISHABLE_KEY)=' | sed -E 's/^API_URL=/SUPABASE_URL=/; s/^SERVICE_ROLE_KEY=/SUPABASE_SERVICE_ROLE_KEY=/; s/^SECRET_KEY=/SUPABASE_SECRET_KEY=/; s/^ANON_KEY=/SUPABASE_ANON_KEY=/; s/^PUBLISHABLE_KEY=/SUPABASE_PUBLISHABLE_KEY=/'
    ;;
  *) sed -n '2,10p' "$0"; exit 1 ;;
esac
