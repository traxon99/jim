// prebuild step (see package.json) — applies @jim/db migrations and reseeds
// the global exercise catalog, but only for a production deploy (Vercel's
// VERCEL_ENV=production, or JIM_DEPLOY_ENV=production on any other host —
// see @jim/core's deploy-env, issue #895), or a build that opts in with
// JIM_MIGRATE_ON_BUILD=1.
//
// Vercel preview deploys share the production database, so letting an
// unmerged branch's preview migrate it applies schema changes before they
// merge — and if the branch's migration is later renumbered (say, after
// merging main), production has a migration the repo no longer describes and
// the next real deploy fails re-running it. A local `pnpm build` used to
// migrate and reseed whatever DATABASE_URL pointed at (issue #533), which
// could be production's, so it now has to ask for it.
//
// Docker images (apps/web/Dockerfile) skip this at build time with
// JIM_SKIP_BUILD_MIGRATE=1: the self-hosted stack migrates in its own
// one-shot `migrate` service instead (deploy/selfhost).
import { spawnSync } from "node:child_process";
import { deployEnv, isProductionDeploy } from "@jim/core/deploy-env";

const env = deployEnv(process.env);
const optedIn = process.env.JIM_MIGRATE_ON_BUILD === "1";
if (process.env.JIM_SKIP_BUILD_MIGRATE === "1") {
  console.log("[prebuild] JIM_SKIP_BUILD_MIGRATE=1; migrations run at deploy time instead.");
  process.exit(0);
}
if (!isProductionDeploy(process.env) && !optedIn) {
  console.log(
    env
      ? `[prebuild] Skipping migrations and seed on a ${env} build.`
      : "[prebuild] Skipping migrations and seed outside a production deploy. Set JIM_MIGRATE_ON_BUILD=1 to run them.",
  );
  process.exit(0);
}

for (const script of ["db:migrate", "db:seed"]) {
  const result = spawnSync("pnpm", ["--filter", "@jim/db", "run", script], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
