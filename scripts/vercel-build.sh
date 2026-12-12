#!/bin/sh
# Build command for Vercel (Project Settings > Build Command: sh scripts/vercel-build.sh).
# 1. Applies migrations over the direct (unpooled) database URL when Neon gives one.
# 2. Loads the demo company only when SEED_DEMO=1 (the seed WIPES and re-creates demo
#    data). Set it for the first deploy, then remove it.
# 3. Builds the app.
set -eu
MIGRATE_URL="${DATABASE_URL_UNPOOLED:-${POSTGRES_URL_NON_POOLING:-${DATABASE_URL:-}}}"
if [ -z "$MIGRATE_URL" ]; then
  echo "DATABASE_URL is not set: connect a Postgres database to this project first" >&2
  exit 1
fi
npx prisma generate
DATABASE_URL="$MIGRATE_URL" npx prisma migrate deploy
if [ "${SEED_DEMO:-}" = "1" ]; then
  echo "SEED_DEMO=1: loading the demo company (wipes demo data)"
  DATABASE_URL="$MIGRATE_URL" npx prisma db seed
fi
npx next build
