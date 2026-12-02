#!/bin/sh
# Runs backup.sh once a day at BACKUP_HOUR (UTC). A failed backup is logged
# and retried the next day; `docker compose logs backup` shows the history.
set -u
hour=${BACKUP_HOUR:-3}
echo "[backup] scheduled daily at ${hour}:00 UTC"
while true; do
  now=$(date -u +%s)
  next=$(date -u -d "today ${hour}:00" +%s)
  [ "$next" -le "$now" ] && next=$(date -u -d "tomorrow ${hour}:00" +%s)
  sleep $((next - now))
  sh /backup-scripts/backup.sh || echo "[backup] FAILED at $(date -u)"
done
