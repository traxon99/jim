#!/usr/bin/env bash
# Builds and (re)starts the self-hosted stack from this checkout (issues #899,
# #900). With --pull, first fast-forwards the checkout to its upstream branch
# and does nothing if there's no new commit — what the cron/systemd updater
# runs, so a push to main reaches the box within a few minutes.
#
#   ./update.sh            # build and restart from the current checkout
#   ./update.sh --pull     # only when the upstream branch has moved
set -euo pipefail
cd "$(dirname "$0")"
repo=$(git rev-parse --show-toplevel)

if [ "${1:-}" = "--pull" ]; then
  git -C "$repo" fetch --quiet
  if [ "$(git -C "$repo" rev-parse HEAD)" = "$(git -C "$repo" rev-parse '@{u}')" ]; then
    exit 0
  fi
  git -C "$repo" merge --ff-only --quiet '@{u}'
fi

# Docker builds have no .git, so the version is counted here (issue #895):
# major.minor from version.json, patch = commits since it last changed.
version_file="$repo/apps/web/version.json"
major=$(sed -n 's/.*"major": *\([0-9]*\).*/\1/p' "$version_file")
minor=$(sed -n 's/.*"minor": *\([0-9]*\).*/\1/p' "$version_file")
base=$(git -C "$repo" log -1 --format=%H -- apps/web/version.json)
patch=$(git -C "$repo" rev-list --count "$base..HEAD")
export JIM_APP_VERSION="$major.$minor.$patch"
export JIM_GIT_SHA=$(git -C "$repo" rev-parse HEAD)

echo "[update] $(date -u +%FT%TZ) building $JIM_APP_VERSION (${JIM_GIT_SHA:0:7})"
docker compose build --pull
docker compose up -d --remove-orphans --wait
docker image prune -f >/dev/null
echo "[update] running $JIM_APP_VERSION"
