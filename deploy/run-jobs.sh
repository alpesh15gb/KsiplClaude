#!/bin/sh
# Runs every scheduled job that is due, once. Use it from cron or the systemd
# timer in this folder ONLY when the built-in scheduler is off (JOBS_SCHEDULER=off).
#   HRMS_URL     where the app answers, e.g. https://hrms.example.in (default http://127.0.0.1:3000)
#   JOBS_SECRET  the same long random string as in the app's environment
# Exit code 0 also when another run already holds the lock (HTTP 409).
set -eu
: "${JOBS_SECRET:?Set JOBS_SECRET to the same value the app uses}"
url="${HRMS_URL:-http://127.0.0.1:3000}/api/integrations/jobs/tick${1:+?job=$1}"
code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 900 -X POST -H "Authorization: Bearer ${JOBS_SECRET}" "$url")
case "$code" in
  200|409) exit 0 ;;
  *) echo "jobs tick answered HTTP $code" >&2; exit 1 ;;
esac
