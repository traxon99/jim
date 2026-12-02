# Backup sidecar (issue #901): pg_dump matching the server's major version,
# plus rclone for the off-box copy (S3, Backblaze B2, Cloudflare R2, …).
FROM postgres:17
RUN apt-get update \
  && apt-get install -y --no-install-recommends rclone ca-certificates \
  && rm -rf /var/lib/apt/lists/*
