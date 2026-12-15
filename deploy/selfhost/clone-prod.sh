#!/usr/bin/env bash
# Copies hosted production's data into this stack (issue #903, step 1:
# rehearse from a prod dump). Read-only against production.
#
#   ./clone-prod.sh                 # dump production, then load it
#   ./clone-prod.sh --from <dir>    # load an earlier dump from backups/prod-clone/
#
# Asks for production's Postgres connection string (Supabase → Connect →
# Session pooler, with the password; input hidden), takes a fresh backup of
# this stack, and dumps production's public, auth, storage and drizzle schemas
# in the same format as backup/backup.sh.
#
# It loads rows, not schema: both databases are on the same migrations, and
# restore.sh's drop-and-recreate fails here (this stack's storage-api has
# tables hosted Supabase doesn't, and storage policies depend on auth.uid()).
# In one transaction it empties every table in public, auth and drizzle and
# copies production's rows in, so a failure leaves this stack as it was.
# Storage is left alone: production has no photo objects, and the
# progress-photos bucket already exists here.
#
# This stack keeps its own GYM_CARD_KEY, STRAVA_TOKEN_KEY and VAPID keys, so
# its worker can't push to production's subscribers or refresh their Strava
# tokens. Gym cards and Strava links don't open here as a result.
set -euo pipefail
cd "$(dirname "$0")"

if [ "${1:-}" = "--from" ]; then
  dir=$(cd "${2:?usage: ./clone-prod.sh --from <dump directory>}" && pwd)
  [ -f "$dir/jim.dump" ] || { echo "No jim.dump in $dir" >&2; exit 1; }
  echo "== Backing up this stack first"
  docker compose exec -T backup sh /backup-scripts/backup.sh
else
  read -rsp "Production Postgres connection string (hidden): " PGURL; echo
  [ -n "$PGURL" ] || { echo "Nothing entered." >&2; exit 1; }

  echo "== Backing up this stack first"
  docker compose exec -T backup sh /backup-scripts/backup.sh

  dir=$PWD/backups/prod-clone/$(date -u +%Y-%m-%dT%H%M%SZ)
  mkdir -p "$dir"
  echo "== Dumping production"
  docker compose run --rm --no-deps -T -e PGURL="$PGURL" -v "$dir:/out" \
    --entrypoint sh backup -ec '
    pg_dump --format=custom --no-password \
      --schema=public --schema=auth --schema=storage --schema=drizzle \
      --file=/out/jim.dump "$PGURL"
    cd /out && sha256sum jim.dump > SHA256SUMS
    chown -R "$(stat -c %u:%g /out/..)" /out
  '
  unset PGURL
  echo "Dump: $dir ($(du -sh "$dir" | cut -f1))"
fi
[ ! -f "$dir/SHA256SUMS" ] || (cd "$dir" && sha256sum -c --ignore-missing SHA256SUMS)

echo "== Loading production's rows"
load=$(mktemp)
trap 'rm -f "$load"; docker compose up -d >/dev/null 2>&1 || true' EXIT
tables=$(docker compose exec -T db psql -U supabase_admin -d postgres -tAc \
  "select string_agg(format('%I.%I', schemaname, tablename), ', ')
     from pg_tables where schemaname in ('public','auth','drizzle')")
{
  # Skip FK checks and triggers while the rows go in (needs a superuser).
  echo "SET session_replication_role = replica;"
  echo "TRUNCATE $tables CASCADE;"
  docker compose run --rm --no-deps -T -v "$dir:/restore:ro" --entrypoint sh backup -ec '
    pg_restore --data-only --schema=public --schema=auth --schema=drizzle \
      -f - /restore/jim.dump
  ' 2>/dev/null | grep -v '^SET transaction_timeout'
} > "$load"
grep -q '^COPY auth.users ' "$load" || { echo "Dump has no auth.users rows; nothing changed." >&2; exit 1; }

docker compose stop web mcp worker gotrue
docker compose exec -T db psql -U supabase_admin -d postgres \
  -v ON_ERROR_STOP=1 --single-transaction -q -o /dev/null < "$load"
docker compose up -d --wait gotrue web mcp
docker compose up -d

echo "== Check"
docker compose exec -T db psql -U postgres -tAc \
  "select 'users', count(*) from auth.users union all
   select 'sets', count(*) from public.sets union all
   select 'drizzle migrations', count(*) from drizzle.__drizzle_migrations"
echo "Loaded $dir."
