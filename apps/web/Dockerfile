# The Jim web app (Next.js) as a container, for self-hosting (issue #896,
# docs/SELF-HOSTING.md). Vercel doesn't use this file. Build from the repo
# root so the workspace packages are in context:
#
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_SUPABASE_URL=https://jim.example.com \
#     --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=... \
#     -t jim-web .
#
# NEXT_PUBLIC_* values are inlined into the bundle at build time, so they are
# build args, not runtime env. Everything else (DATABASE_URL, VAPID private
# key, Strava, scheduler secret…) is runtime env.
#
# The same image runs migrations as a one-shot (deploy/selfhost's `migrate`
# service): `pnpm --filter @jim/db db:migrate`, `db:seed`, then the release
# push. A container start never migrates on its own.

FROM node:22-slim AS deps
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
# apps/mcp too: the web app's dev-stack scripts import MCP tools, and
# `next build` type-checks them.
COPY apps/mcp/package.json apps/mcp/
RUN pnpm install --frozen-lockfile

FROM deps AS build
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY
ARG NEXT_PUBLIC_MCP_URL
# JIM_SKIP_BUILD_MIGRATE: migrations run at deploy time in the migrate
# service, not in the build. Docker builds have no .git: the deploy script
# counts commits on the host and passes the version in (issue #895).
ARG JIM_APP_VERSION
ARG JIM_GIT_SHA
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_VAPID_PUBLIC_KEY=$NEXT_PUBLIC_VAPID_PUBLIC_KEY \
    NEXT_PUBLIC_MCP_URL=$NEXT_PUBLIC_MCP_URL \
    JIM_APP_VERSION=$JIM_APP_VERSION \
    JIM_GIT_SHA=$JIM_GIT_SHA \
    JIM_SKIP_BUILD_MIGRATE=1 \
    NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json biome.json ./
COPY packages/core packages/core
COPY packages/db packages/db
COPY apps/mcp apps/mcp
COPY apps/web apps/web
# prebuild (skipped, see above), next build, then postbuild: the service
# worker's precache manifest, and the release push, which skips because
# JIM_DEPLOY_ENV isn't set at build time.
RUN pnpm --filter @jim/web build

FROM node:22-slim AS runtime
# next start re-reads next.config.ts, which resolves the version again.
ARG JIM_APP_VERSION
ARG JIM_GIT_SHA
ENV JIM_APP_VERSION=$JIM_APP_VERSION \
    JIM_GIT_SHA=$JIM_GIT_SHA
RUN corepack enable && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates wget \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
WORKDIR /repo/apps/web
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null || exit 1
CMD ["node_modules/.bin/next", "start", "-p", "3000"]
