#!/bin/sh
# One backup of the self-hosted Jim (issue #901): a custom-format pg_dump of
# the schemas Jim's data lives in (public, auth, storage, drizzle) and a tar
# of the progress-photo objects. Written to /backups/daily/<stamp>/, copied to
# /backups/weekly/ on Sundays, pruned to BACKUP_KEEP_DAILY / BACKUP_KEEP_WEEKLY,
# then synced off the box with rclone when BACKUP_RCLONE_REMOTE is set.
set -eu

stamp=$(date -u +%Y-%m-%dT%H%M%SZ)
dir=/backups/daily/$stamp
mkdir -p "$dir"

pg_dump --format=custom --no-password \
  --schema=public --schema=auth --schema=storage --schema=drizzle \
  --file="$dir/jim.dump"
tar -C /storage -czf "$dir/storage.tar.gz" .
( cd "$dir" && sha256sum jim.dump storage.tar.gz > SHA256SUMS )
# Owned like the backups folder itself, so the host user can manage them.
chown -R "$(stat -c %u:%g /backups)" /backups/daily
echo "[backup] wrote $dir ($(du -sh "$dir" | cut -f1))"

if [ "$(date -u +%u)" = "7" ]; then
  mkdir -p /backups/weekly
  cp -r "$dir" "/backups/weekly/$stamp"
  chown -R "$(stat -c %u:%g /backups)" /backups/weekly
fi

prune() {
  keep=$1
  folder=$2
  [ -d "$folder" ] || return 0
  ls -1 "$folder" | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
    rm -rf "${folder:?}/$old"
    echo "[backup] pruned $folder/$old"
  done
}
prune "${BACKUP_KEEP_DAILY:-7}" /backups/daily
prune "${BACKUP_KEEP_WEEKLY:-4}" /backups/weekly

if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  rclone sync /backups "$BACKUP_RCLONE_REMOTE" --transfers 2
  echo "[backup] synced to $BACKUP_RCLONE_REMOTE"
fi
