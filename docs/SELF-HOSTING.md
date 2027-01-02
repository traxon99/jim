# Self-hosting Jim

Jim runs in two ways from the same code:

- **Hosted** (production today): the web app on Vercel, Postgres, Auth and Storage on Supabase,
  the MCP server on Fly, delayed jobs on Upstash QStash.
- **Self-hosted**: everything in one `docker compose` stack on a machine you control
  (`deploy/selfhost/`). This guide covers that one. ADR-029 records why both exist.

Hosted services are adapters, picked by environment variables. A self-hosted stack never needs a
Vercel, Supabase, Fly or Upstash account.

## What runs

| Service   | Image                          | Role                                                           |
| --------- | ------------------------------ | -------------------------------------------------------------- |
| `db`      | `supabase/postgres`            | Postgres with Supabase's roles, `auth`/`storage` schemas, `auth.uid()` |
| `gotrue`  | `supabase/gotrue`              | Sign-up, sign-in, password reset, TOTP for `/admin`, JWTs       |
| `storage` | `supabase/storage-api`         | The private progress-photos bucket (files on a volume)          |
| `migrate` | `jim-web` (one-shot)           | Drizzle migrations, exercise catalog seed, the "Jim updated" push |
| `web`     | `jim-web` (`apps/web/Dockerfile`) | The Next.js app                                              |
| `mcp`     | `jim-mcp` (`apps/mcp/Dockerfile`) | The MCP server and `/v1` read API                            |
| `worker`  | `jim-web`                      | The Postgres scheduler (ADR-028): rest timer, idle alerts, Strava |
| `caddy`   | `caddy:2`                      | HTTPS; routes `/auth/v1` and `/storage/v1` to GoTrue and storage |
| `backup`  | `deploy/selfhost/backup`       | Nightly `pg_dump` and photo archive, optional off-box copy      |

Two public hostnames point at Caddy: the **app** (web, auth, storage, so
`NEXT_PUBLIC_SUPABASE_URL` is the app's own URL) and the **MCP server** (its own OAuth issuer).
Inside the stack those hostnames resolve to Caddy directly, so the apps never go out to the
internet and back to reach themselves.

## Requirements

- A Linux machine with Docker and the compose plugin. 2 GB RAM runs it; 4 GB builds it
  comfortably.
- `git`, `bash`, `openssl` on the host.
- Two hostnames (e.g. `jim.example.com` and `mcp.jim.example.com`) and one of:
  - ports 80 and 443 reachable from the internet (Caddy gets Let's Encrypt certificates), or
  - a proxy that already terminates HTTPS, such as a Cloudflare Tunnel.
- Optional: SMTP for confirmation and reset mail, a Strava API application, an S3-compatible
  bucket for off-box backups.

## First run

```bash
git clone https://github.com/traxon99/jim.git
cd jim/deploy/selfhost
./init-env.sh jim.example.com mcp.jim.example.com
./update.sh
./smoke.sh
```

`init-env.sh` writes `.env` with fresh secrets and refuses to overwrite one. **Back `.env` up**
(see Backups): `GYM_CARD_KEY`, `STRAVA_TOKEN_KEY` and `GARMIN_TOKEN_KEY` encrypt stored data, and the VAPID pair is
what every phone's push subscription is tied to.

`update.sh` counts the version from git history, builds the images and starts the stack. The
first build takes a few minutes. `smoke.sh` checks every service and does a sign-up, a sync push
and pull and a private photo upload with throwaway accounts.

### Behind a Cloudflare Tunnel (or another TLS proxy)

```bash
JIM_BEHIND_PROXY=1 ./init-env.sh jim.example.com mcp.jim.example.com
```

Caddy then listens only on `127.0.0.1:8443` (and `:8480`) with its own internal certificate. In
the tunnel, add a public hostname for **each** of the two hosts with service
`https://localhost:8443` and, under TLS, **No TLS Verify** on (the origin certificate is Caddy's
internal one). Cloudflare creates the DNS records.

## Configuration

Everything lives in `deploy/selfhost/.env`. Change it, then run `./update.sh` (a change to a
`NEXT_PUBLIC_*` value or a hostname needs the rebuild `update.sh` does).

| Variable | What it does |
| --- | --- |
| `JIM_APP_HOST`, `JIM_MCP_HOST` | Public hostnames. Changing the app host after people install Jim makes them reinstall: push subscriptions and IndexedDB belong to the origin. |
| `JIM_TLS` | `internal` behind a TLS proxy, else an email for Let's Encrypt. |
| `JIM_HTTP_BIND`, `JIM_HTTPS_BIND` | Where Caddy listens (`80`/`443`, or `127.0.0.1:…`). |
| `JIM_HOST_NAME`, `JIM_REGION` | What the admin Health page shows as the host. |
| `POSTGRES_PASSWORD` | Every database role's password. Only read when the database volume is first created. |
| `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY` | GoTrue's signing secret and the two API keys signed with it. Changing the secret signs everyone out and needs new keys. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push. Never rotate casually: every subscription dies. |
| `GYM_CARD_KEY`, `STRAVA_TOKEN_KEY`, `GARMIN_TOKEN_KEY` | Encrypt gym card codes, Strava tokens and Garmin tokens. Never change once used. |
| `JIM_SCHEDULER_SECRET` | Signs the worker's callbacks to the web app (ADR-028). |
| `MAILER_AUTOCONFIRM`, `SMTP_*` | Email. Without SMTP, leave autoconfirm on: accounts are confirmed at sign-up and password reset mail can't be sent. With SMTP, set `MAILER_AUTOCONFIRM=false`. |
| `DISABLE_SIGNUP` | `true` once everyone who should have an account has one. |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_WEBHOOK_VERIFY_TOKEN` | Strava sync. The Strava app's callback domain is `JIM_APP_HOST`. |
| `GARMIN_CLIENT_ID`, `GARMIN_CLIENT_SECRET`, `GARMIN_WEBHOOK_SECRET` | Garmin Connect. The secret goes in the webhook address given to Garmin. |
| `GITHUB_FEEDBACK_REPO`, `GITHUB_FEEDBACK_TOKEN` | Profile → Feedback files GitHub issues. |
| `BACKUP_*`, `RCLONE_CONFIG_OFFSITE_*` | Backups, below. |

The apps' own variables (including the host-neutral `JIM_DEPLOY_ENV`, `JIM_APP_URL`,
`JIM_GIT_SHA`, `JIM_APP_VERSION` from issue #895) are set by `docker-compose.yml`; see
`apps/web/.env.example` and `apps/mcp/.env.example` for what each does.

### Optional services

- **Email.** Any SMTP provider (Postmark, Resend, Amazon SES, Fastmail…). Sign-up and reset links
  use `deploy/selfhost/templates/`, which carry the `token_hash` Jim's `/auth/confirm` expects.
- **Strava.** Create an app at strava.com/settings/api with callback domain `JIM_APP_HOST`, fill
  in the three variables, then create the webhook subscription as ADR-024 describes, with
  callback `https://JIM_APP_HOST/api/strava/webhook`.
- **Garmin.** `GARMIN_TOKEN_KEY` is enough to connect with your own Garmin personal API key. For
  Garmin's sign-in, create an app in Garmin's Connect Developer Program with redirect URL
  `https://JIM_APP_HOST/api/garmin/callback` and set its endpoints as ADR-030 describes, all to
  `https://JIM_APP_HOST/api/garmin/webhook/GARMIN_WEBHOOK_SECRET`. Stacks made before #966 need
  `GARMIN_TOKEN_KEY` and `GARMIN_WEBHOOK_SECRET` added to `.env`.
- **Claude (MCP).** In Claude, add a custom connector at `https://JIM_MCP_HOST/mcp`. Settings →
  Connect Claude in the app shows the same URL.
- **Admin.** Admin is script-only (ADR-023). Sign up in the app first, then:

  ```bash
  docker compose run --rm --no-deps -w /repo/apps/web migrate node_modules/.bin/tsx scripts/admin.ts grant-admin you@example.com
  ```

  and enrol TOTP when `/admin` asks. `clear-mfa` and `delete-user` work the same way
  (`delete-user` also needs the service-role key, which the running services never hold: add
  `-e SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from .env>` after `--rm`).

## Upgrades

```bash
cd jim/deploy/selfhost
./update.sh --pull
```

`--pull` fast-forwards the checkout and does nothing if there's no new commit, so it is safe to
run from cron. The `migrate` service applies new migrations before the new `web`, `mcp` and
`worker` start. To deploy on every push to `main` automatically:

```bash
( crontab -l 2>/dev/null; echo "*/5 * * * * $PWD/update.sh --pull >> $PWD/update.log 2>&1" ) | crontab -
```

## Backups

The `backup` service runs `backup/backup.sh` every night at `BACKUP_HOUR` (UTC). Each backup is a
folder under `BACKUP_DIR` (default `deploy/selfhost/backups/daily/<timestamp>/`) with:

- `jim.dump`: `pg_dump --format=custom` of the `public`, `auth`, `storage` and `drizzle` schemas,
  so accounts (with their password hashes and TOTP factors) come back with the data;
- `storage.tar.gz`: the progress-photo files;
- `SHA256SUMS`.

Sunday's is also copied to `weekly/`. It keeps `BACKUP_KEEP_DAILY` (7) daily and
`BACKUP_KEEP_WEEKLY` (4) weekly copies. Run one now with:

```bash
docker compose exec backup sh /backup-scripts/backup.sh
```

**Off the box.** Set `BACKUP_RCLONE_REMOTE=offsite:<bucket>/<path>` and the
`RCLONE_CONFIG_OFFSITE_*` variables for any S3-compatible bucket, e.g. Cloudflare R2
(`PROVIDER=Cloudflare`, `ENDPOINT=https://<account>.r2.cloudflarestorage.com`) or Backblaze B2
(`PROVIDER=Other`, `ENDPOINT=https://s3.<region>.backblazeb2.com`). Each backup then ends with an
`rclone sync` of the whole backups folder.

**Keep `.env` somewhere else too** (a password manager): a database backup without
`GYM_CARD_KEY`, `STRAVA_TOKEN_KEY` and `GARMIN_TOKEN_KEY` can't open gym cards, Strava links or
Garmin links.

### Restore

```bash
./restore.sh backups/daily/2026-12-03T030000Z
```

It checks the checksums, stops the app services, replaces the four schemas and the photo files,
and starts everything again. It works on the same stack or on a fresh one made with the same
`.env` (copy it over before `./update.sh`).

**Restore drill (2026-12-02).** A backup of jim-local was restored into a second, empty stack
(own project name and ports, same `.env`). The restored account signed in with its original
password, its progress photo was served to it, the 942 catalog exercises and all 98 migrations
were present, and `migrate` found nothing to do. Repeat the drill after any change to the backup
scripts.

## Troubleshooting

- `docker compose ps` and `docker compose logs <service>`. Everything but `worker`, `backup` and
  the one-shot `migrate` has a health check.
- **Sign-in works but every API call is 401:** the web app can't reach GoTrue at the app host.
  Check `docker compose exec web node -e "fetch('https://'+process.env.JIM_APP_URL.slice(8)+'/auth/v1/health').then(r=>console.log(r.status))"`.
- **Rest timer pushes don't arrive:** `docker compose logs worker`, and
  `SELECT path, attempts, last_error FROM scheduled_jobs ORDER BY created_at DESC LIMIT 10;`.
- **Confirmation mail links fail:** `SMTP_*` is set but the templates aren't being used; GoTrue
  logs say why (`docker compose logs gotrue`).

## Moving hosted production here

Not yet: issue #903 covers it, gated on the parallel stack passing its parity checklist.

**Rehearsal: copy production's data into this stack.** `./clone-prod.sh` asks for production's
Postgres connection string (Supabase → Connect → Session pooler, with the password; input hidden),
backs this stack up, dumps production read-only into `backups/prod-clone/<timestamp>/`, and
replaces this stack's rows in `public`, `auth` and `drizzle` with production's in one transaction.
`./clone-prod.sh --from backups/prod-clone/<timestamp>` loads an earlier dump again.

- It loads rows, not schema, so both sides must be on the same migrations. `restore.sh` can't be
  used for a hosted dump: the self-hosted storage-api has tables hosted Supabase doesn't
  (`iceberg_*`), and the storage policies depend on `auth.uid()`, so dropping either schema fails.
- Storage is left as it is. Production's photo objects (none on 2026-12-07) aren't copied.
- This stack keeps its own `GYM_CARD_KEY`, `STRAVA_TOKEN_KEY` and VAPID keys, so its worker can't
  push to production's subscribers or refresh their Strava tokens. Gym cards and Strava links
  don't open here as a result. The real cutover carries production's keys over.
- Accounts sign in with their production passwords.
