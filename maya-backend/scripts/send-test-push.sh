#!/usr/bin/env bash
# Sends a test push to one learner through the LOCAL backend (POST /v1/admin/notifications/test).
# Usage: scripts/send-test-push.sh <userId> [link]
# Needs ADMIN_API_KEY and NOTIFICATIONS_SENDER=fcm in maya-backend/.env, and the backend running.
set -euo pipefail
cd "$(dirname "$0")/.."
USER_ID="${1:?usage: scripts/send-test-push.sh <userId> [link]}"
LINK="${2:-/dashboard}"
KEY="$(grep -E '^ADMIN_API_KEY=' .env | head -1 | cut -d= -f2-)"
[ -n "$KEY" ] || { echo "ADMIN_API_KEY missing in .env" >&2; exit 1; }
curl -sS -X POST "http://127.0.0.1:3000/v1/admin/notifications/test" \
  -H "x-admin-token: $KEY" -H "Content-Type: application/json" \
  --data "{\"userId\":\"$USER_ID\",\"title\":\"Hi from Maya\",\"body\":\"This is a test reminder. Tap to open the app.\",\"link\":\"$LINK\"}"
echo
