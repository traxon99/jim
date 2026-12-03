#!/usr/bin/env bash
# Smoke test for a running self-hosted stack (issue #899): health of every
# service, sign-up and sign-in through GoTrue, a sync push and pull through
# the web app with that session, a progress-photo upload that another user
# can't read, and the MCP server's OAuth metadata. Run from this directory
# after `docker compose up -d --wait`; CI runs it against a throwaway stack.
#
#   ./smoke.sh                 # reaches Caddy at 127.0.0.1:${JIM_SMOKE_PORT:-8443}
#
# Creates two throwaway accounts (smoke-<random>@example.com).
set -euo pipefail
cd "$(dirname "$0")"
set -a
# shellcheck disable=SC1091
. ./.env
set +a

port=${JIM_SMOKE_PORT:-8443}
app="https://${JIM_APP_HOST}:${port}"
mcp="https://${JIM_MCP_HOST}:${port}"
curl_() {
  curl -sS -k --resolve "${JIM_APP_HOST}:${port}:127.0.0.1" \
    --resolve "${JIM_MCP_HOST}:${port}:127.0.0.1" "$@"
}
fail() {
  echo "FAIL: $*" >&2
  exit 1
}
pass() { echo "ok   $*"; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

for path in /api/healthz /auth/v1/health /storage/v1/status; do
  [ "$(curl_ -o /dev/null -w '%{http_code}' "$app$path")" = 200 ] || fail "$path"
  pass "$path"
done
[ "$(curl_ -o /dev/null -w '%{http_code}' "$mcp/healthz")" = 200 ] || fail "MCP /healthz"
pass "MCP /healthz"
curl_ "$mcp/.well-known/oauth-authorization-server" | grep -q "\"issuer\":\"https://${JIM_MCP_HOST}" ||
  fail "MCP OAuth metadata"
pass "MCP OAuth metadata"

tag=$(openssl rand -hex 4)
password="Smoke-${tag}-pass!"
signup() {
  curl_ -X POST "$app/auth/v1/signup" -H "apikey: $ANON_KEY" -H 'content-type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$password\"}"
}
a=$(signup "smoke-a-$tag@example.com")
b=$(signup "smoke-b-$tag@example.com")
signin=$(curl_ -X POST "$app/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" \
  -H 'content-type: application/json' \
  -d "{\"email\":\"smoke-a-$tag@example.com\",\"password\":\"$password\"}")
token_a=$(echo "$signin" | json "d['access_token']") || fail "sign-in: $signin"
user_a=$(echo "$signin" | json "d['user']['id']")
token_b=$(echo "$b" | json "d['access_token']") || fail "sign-up: $b"
pass "sign-up and sign-in ($user_a)"
: "$a"

# The browser's session cookie, as @supabase/ssr writes it.
cookie="sb-${JIM_APP_HOST%%.*}-auth-token=base64-$(echo "$signin" | python3 -c \
  "import sys,base64; print(base64.urlsafe_b64encode(sys.stdin.read().strip().encode()).decode().rstrip('='))")"

[ "$(curl_ -o /dev/null -w '%{http_code}' "$app/api/profile")" = 401 ] || fail "profile without a session"
curl_ -H "Cookie: $cookie" "$app/api/profile" | grep -q '"username"' || fail "profile with a session"
pass "web API accepts the GoTrue session"

measurement=$(python3 -c "import uuid; print(uuid.uuid4())")
now=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
push=$(curl_ -X POST -H "Cookie: $cookie" -H 'content-type: application/json' "$app/api/sync/push" -d "{
  \"mutations\": [{\"id\": \"$(python3 -c 'import uuid; print(uuid.uuid4())')\", \"table\": \"bodyMeasurements\",
    \"entity\": {\"id\": \"$measurement\", \"userId\": \"$user_a\", \"kind\": \"bodyweight\", \"value\": \"80.5\",
      \"unit\": \"kg\", \"measuredAt\": \"$now\", \"updatedAt\": \"$now\", \"deviceId\": \"smoke\", \"deletedAt\": null}}]}")
echo "$push" | grep -q '"applied"' || fail "sync push: $push"
found=""
since=0
for _ in $(seq 20); do
  page=$(curl_ -H "Cookie: $cookie" "$app/api/sync/pull?since=$since")
  if echo "$page" | grep -q "$measurement"; then
    found=1
    break
  fi
  [ "$(echo "$page" | json "d['hasMore']")" = True ] || break
  since=$(echo "$page" | json "d['cursor']")
done
[ -n "$found" ] || fail "sync pull didn't return the pushed measurement"
pass "sync push and pull"

object="$app/storage/v1/object/progress-photos/$user_a/smoke-$tag.jpg"
curl_ -X POST -H "Authorization: Bearer $token_a" -H "apikey: $ANON_KEY" -H 'content-type: image/jpeg' \
  --data-binary 'smoke' "$object" | grep -q '"Key"' || fail "photo upload"
read_url="$app/storage/v1/object/authenticated/progress-photos/$user_a/smoke-$tag.jpg"
[ "$(curl_ -H "Authorization: Bearer $token_a" -H "apikey: $ANON_KEY" "$read_url")" = smoke ] ||
  fail "owner reading their photo"
[ "$(curl_ -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token_b" -H "apikey: $ANON_KEY" "$read_url")" != 200 ] ||
  fail "another user read the photo"
pass "progress photo stored and private"

echo "Smoke test passed."
