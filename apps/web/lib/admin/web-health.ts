import { APP_VERSION } from "@/lib/version";
import { deployCommitSha, deployHost, deployRegion } from "@jim/core/deploy-env";
import type { HealthOptions } from "@jim/db/admin";

/**
 * Health as the web app sees it: itself up, the MCP server probed (issue #810).
 * Host-neutral (issue #895): Vercel, or whatever JIM_HOST_NAME / JIM_REGION /
 * JIM_GIT_SHA say on a self-hosted box.
 */
export function webHealthOptions(
  env: Record<string, string | undefined> = process.env,
): HealthOptions {
  const region = deployRegion(env);
  const host = deployHost(env);
  return {
    // This page rendering is the web app answering.
    self: { name: "Web app", detail: region ? `${host} · ${region}` : host, state: "healthy" },
    peer: {
      name: "jim-mcp",
      host: env.JIM_MCP_HOST_NAME || (host === "Vercel" ? "Fly" : host),
      origin: env.NEXT_PUBLIC_MCP_URL || null,
      path: "/healthz",
    },
    deploy: {
      version: APP_VERSION,
      commit: deployCommitSha(env)?.slice(0, 7) ?? null,
      region,
      builtAt: env.JIM_BUILT_AT ?? null,
    },
  };
}
