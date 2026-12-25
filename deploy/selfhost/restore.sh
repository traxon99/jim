#!/usr/bin/env bash
# Restores a backup made by backup/backup.sh into this stack (issue #901).
#
#   ./restore.sh backups/daily/2026-12-03T030000Z
#
# Stops the app services, replaces Jim's schemas (public, auth, storage,
# drizzle) and the photo objects with the backup's, then starts everything
# again. Works on a fresh stack (./init-env.sh with a NEW .env is fine: data
# is keyed by user id, not by the JWT secret — but GYM_CARD_KEY,
# STRAVA_TOKEN_KEY and GARMIN_TOKEN_KEY must be the ones the backup was made
# under, or gym cards, Strava links and Garmin links can't be opened).
set -euo pipefail
cd "$(dirname "$0")"

src=${1:?usage: ./restore.sh <backup directory>}
src=$(cd "$src" && pwd)
[ -f "$src/jim.dump" ] && [ -f "$src/storage.tar.gz" ] || {
  echo "No jim.dump / storage.tar.gz in $src" >&2
  exit 1
}
(cd "$src" && sha256sum -c SHA256SUMS)

echo "This replaces all of Jim's data in this stack with $src."
if [ "${RESTORE_YES:-}" != "1" ]; then
  read -r -p "Type 'restore' to continue: " answer
  [ "$answer" = "restore" ] || exit 1
fi

docker compose stop web mcp worker migrate
# Postgres, GoTrue and storage-api must be up: their own schemas exist first.
docker compose up -d --wait db gotrue storage
docker compose stop gotrue storage

docker compose run --rm -T -v "$src:/restore:ro" --entrypoint sh backup -ec '
  pg_restore --clean --if-exists --no-password --single-transaction \
    --schema=public --schema=auth --schema=storage --schema=drizzle \
    --dbname=postgres /restore/jim.dump
'
docker compose run --rm -T -v "$src:/restore:ro" --user root \
  -v "$(docker volume ls -q | grep -E "^${COMPOSE_PROJECT_NAME:-jim}_storage-data$"):/storage-rw" \
  --entrypoint sh backup -ec '
  find /storage-rw -mindepth 1 -delete
  tar -C /storage-rw -xzf /restore/storage.tar.gz
'

docker compose up -d
echo "Restored from $src."
