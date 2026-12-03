// Host-neutral deploy facts (issue #895). Jim runs on Vercel + Fly today and
// can also run self-hosted (docs/SELF-HOSTING.md). Code that needs to know
// "is this production?", "which commit?" or "where am I?" reads it here, so
// no caller reads a host's own variables directly.
//
// Order: the JIM_* switch wins for the deploy environment, so a self-hosted
// build can say it's production. For the facts a host reports about itself
// (commit, region, production URL), Vercel's and Fly's variables win when
// present and the JIM_* ones are the fallback, so Vercel and Fly behave
// exactly as before.

type Env = Record<string, string | undefined>;

export type DeployEnv = "production" | "preview" | "development";

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** `JIM_DEPLOY_ENV`, else Vercel's `VERCEL_ENV`, else null (a local or unknown build). */
export function deployEnv(env: Env): DeployEnv | null {
  const value = clean(env.JIM_DEPLOY_ENV) ?? clean(env.VERCEL_ENV);
  return value === "production" || value === "preview" || value === "development" ? value : null;
}

/** True only for a production deploy: migrations, seed and the release push run. */
export function isProductionDeploy(env: Env): boolean {
  return deployEnv(env) === "production";
}

/** The deployed commit's full SHA, when the host says. */
export function deployCommitSha(env: Env): string | null {
  return clean(env.VERCEL_GIT_COMMIT_SHA) ?? clean(env.JIM_GIT_SHA);
}

/** The deployed repo as "owner/name", when the host says. */
export function deployRepo(env: Env): string | null {
  const owner = clean(env.VERCEL_GIT_REPO_OWNER);
  const slug = clean(env.VERCEL_GIT_REPO_SLUG);
  if (owner && slug) return `${owner}/${slug}`;
  return clean(env.JIM_GIT_REPO);
}

/** The region this process runs in, when the host says. */
export function deployRegion(env: Env): string | null {
  return clean(env.VERCEL_REGION) ?? clean(env.FLY_REGION) ?? clean(env.JIM_REGION);
}

/** A short name for where this process runs, for the admin Health page. */
export function deployHost(env: Env): string {
  if (clean(env.VERCEL) || clean(env.VERCEL_ENV)) return "Vercel";
  if (clean(env.FLY_APP_NAME) || clean(env.FLY_REGION)) return "Fly";
  return clean(env.JIM_HOST_NAME) ?? "Self-hosted";
}

/** The web app's public origin, e.g. "https://jim.example.com", without a trailing slash. */
export function deployAppUrl(env: Env): string | null {
  const explicit = clean(env.JIM_APP_URL);
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercelHost = clean(env.VERCEL_PROJECT_PRODUCTION_URL);
  return vercelHost ? `https://${vercelHost}` : null;
}
