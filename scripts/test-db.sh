#!/usr/bin/env bash
# Helper for the throwaway TEST database (hrms_test). Never touches the dev DB.
#   scripts/test-db.sh migrate   apply migrations to the test DB
#   scripts/test-db.sh reset     drop everything in the test DB and re-apply migrations
#                                (Prisma asks for explicit human consent if an AI agent runs this)
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${TEST_DATABASE_URL:-}" ] && [ -f .env ]; then
  TEST_DATABASE_URL="$(grep -E '^TEST_DATABASE_URL=' .env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
if [ -z "${TEST_DATABASE_URL:-}" ]; then
  echo "TEST_DATABASE_URL is not set (see .env.example)." >&2
  exit 1
fi

db_name="${TEST_DATABASE_URL##*/}"
db_name="${db_name%%\?*}"
case "$db_name" in
  *test*) ;;
  *) echo "Refusing: database \"$db_name\" doesn't look like a test database." >&2; exit 1 ;;
esac

case "${1:-migrate}" in
  migrate) DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy ;;
  reset)   DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate reset --force --skip-seed ;;
  *) echo "Usage: $0 [migrate|reset]" >&2; exit 1 ;;
esac
