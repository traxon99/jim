import { isCoopPagePath } from "@/lib/coop/link";
import { isCrossOriginMutation } from "@/lib/security/csrf";
import { isPublicSharePath } from "@/lib/sharing/public-share";
import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { bearerToken } from "./bearer";
import { supabaseEnv } from "./env";

const PUBLIC_PATHS = [
  "/login",
  "/signup",
  "/forgot-password",
  "/privacy",
  "/welcome",
  "/auth/confirm",
  "/auth/confirmed",
  "/auth/auth-code-error",
  // The MCP server's health probe of the web app (#811).
  "/api/healthz",
  // Telemetry sent before sign-in (sign-up, onboarding). The route itself
  // drops a signed-out batch with a 204, so the proxy mustn't 401 it (#994).
  "/api/telemetry",
  // QStash's server-to-server callbacks: no cookie, authenticated by their
  // request signature instead (app/api/push/rest-timer/fire/route.ts).
  "/api/push/rest-timer/fire",
  "/api/push/workout-idle/fire",
  // Strava's webhook (handshake and deauthorization events) and the QStash
  // callback that posts a workout: no cookie (issue #836).
  "/api/strava/webhook",
  "/api/strava/post",
  // Garmin's notifications: no cookie or signature, so the path ends in a
  // secret the route checks (issue #966).
  "/api/garmin/webhook/",
];

/**
 * Refreshes the Supabase session cookie on every request and redirects
 * unauthenticated requests away from everything but the sign-in flow.
 * Session Server Components can't write cookies (see lib/supabase/server.ts),
 * so this is the one place a refreshed token actually gets persisted.
 */
export async function updateSession(request: NextRequest) {
  // Cookie-auth API routes must not be drivable from another site (CSRF).
  if (
    isCrossOriginMutation({
      method: request.method,
      pathname: request.nextUrl.pathname,
      origin: request.headers.get("origin"),
      requestOrigin: request.nextUrl.origin,
    })
  ) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let response = NextResponse.next({ request });

  const { url, anonKey } = supabaseEnv();
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Fail closed: any error (network blip, unreachable Supabase, invalid
  // token) is treated as "no session" rather than letting the request through.
  // The native app sends its access token instead of a cookie (ADR-031), on
  // API routes only: pages stay cookie-only.
  const token = request.nextUrl.pathname.startsWith("/api/") ? bearerToken(request.headers) : null;
  const claims = await supabase.auth.getClaims(token ?? undefined).catch((error) => {
    console.error("[proxy] getClaims failed, treating as unauthenticated:", error);
    return null;
  });
  const isPublicPath =
    PUBLIC_PATHS.some((path) => request.nextUrl.pathname.startsWith(path)) ||
    isPublicSharePath(request.nextUrl.pathname) ||
    // Signed out, a co-op link (#976) still shows its code to enter in Jim.
    isCoopPagePath(request.nextUrl.pathname);

  if (!claims?.data?.claims && !isPublicPath) {
    // API callers (the sync engine, fetch clients) need a status they can
    // act on. A redirect to /login would be followed by fetch and come back
    // as a 200 HTML page that fails to parse as JSON (#487).
    if (request.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
    // A first visit sees what Jim is; any other page wants a sign-in.
    if (request.nextUrl.pathname === "/") {
      return NextResponse.redirect(new URL("/welcome", request.url));
    }
    const redirectUrl = new URL("/login", request.url);
    redirectUrl.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(redirectUrl);
  }

  if (
    claims?.data?.claims &&
    (request.nextUrl.pathname === "/login" || request.nextUrl.pathname === "/signup")
  ) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  return response;
}
