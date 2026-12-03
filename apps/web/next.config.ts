import type { NextConfig } from "next";
import { resolveAppVersion } from "./lib/version/resolve";
import versionBase from "./version.json";

/** Files no server function needs; matched against every route's trace. */
export const TRACE_EXCLUDES = [
  "../../node_modules/.pnpm/sharp@*/**",
  "../../node_modules/.pnpm/@img+*/**",
  "node_modules/sharp/**",
  "node_modules/@img/**",
];

export default async function config(): Promise<NextConfig> {
  return {
    env: {
      // Shown on Profile and attached to feedback — see lib/version/resolve.ts.
      NEXT_PUBLIC_APP_VERSION: await resolveAppVersion({ base: versionBase, cwd: process.cwd() }),
      // When this build ran, for the admin Health page's last deploy (#810).
      JIM_BUILT_AT: new Date().toISOString(),
    },
    // Next traces sharp and both Linux libvips builds (glibc + musl, ~37 MB)
    // into every server function for its image optimizer. Jim doesn't use
    // next/image, and Vercel optimizes images outside the functions, so it's
    // dead weight that every deployment stores again and that filled the free
    // plan's 10 GB of Function Storage. Docker runs `next start` from the full
    // node_modules, so it doesn't read these traces. See docs/LESSONS.md.
    outputFileTracingExcludes: {
      "**/*": TRACE_EXCLUDES,
    },
    experimental: {
      // The (shell) pages are all dynamic (auth check reads cookies), so by
      // default Next re-fetches them from the server on every tab switch.
      // Reusing a recently-visited page for a few seconds removes that
      // round-trip lag when hopping between tabs.
      staleTimes: {
        dynamic: 30,
      },
    },
  };
}
