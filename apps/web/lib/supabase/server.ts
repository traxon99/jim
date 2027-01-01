import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { bearerToken } from "./bearer";
import { supabaseEnv } from "./env";

/**
 * For Server Components, Server Actions and Route Handlers. Create a new one
 * per request — never share an instance across requests.
 *
 * Server Components can't write cookies (Next.js throws), so a session
 * refreshed while rendering one won't persist — that's `proxy.ts`'s job,
 * which runs first on every request and can. Called from a Route Handler or
 * Server Action, this client's own cookie writes do take effect.
 *
 * A request with an `Authorization: Bearer` access token (the native app,
 * ADR-031) is that token's user, whatever cookies it also has.
 */
export async function createClient() {
  // cookies() first: it's what tells Next's static-generation pass this page
  // is dynamic. Validating env vars first would throw during that pass as a
  // hard prerender error instead, rather than deferring to a request.
  const cookieStore = await cookies();
  const token = bearerToken(await headers());
  const { url, anonKey } = supabaseEnv();
  if (token) return createBearerClient(url, anonKey, token);

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component — proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

/** A client acting as the access token's user, with no session of its own to refresh or save. */
function createBearerClient(url: string, anonKey: string, token: string) {
  const client = createServerClient(url, anonKey, {
    cookies: { getAll: () => [], setAll: () => {} },
    // Storage calls go out as the user too.
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  // Every caller asks `getClaims()` who the user is; without a session it
  // would answer nobody, so it checks this token instead.
  const getClaims = client.auth.getClaims.bind(client.auth);
  client.auth.getClaims = (jwt, options) => getClaims(jwt ?? token, options);
  return client;
}
