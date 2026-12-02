# GoTrue email templates

Jim's `/auth/confirm` route verifies a `token_hash` (it calls `verifyOtp`), so the links in
sign-up and password-reset mail must carry one. GoTrue's built-in templates link to
`/auth/v1/verify` instead, which doesn't work with Jim. Caddy serves these files to GoTrue on the
compose network (`http://caddy:8088/…`), and `docker-compose.yml` points
`GOTRUE_MAILER_TEMPLATES_*` at them.

`{{ .RedirectTo }}` is the URL the app passed (`https://<app>/auth/confirm?next=…`), so the token
is appended with `&`. On hosted Supabase the same templates are set in the dashboard under
Authentication → Email Templates.
