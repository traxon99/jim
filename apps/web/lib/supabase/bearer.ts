/**
 * The Supabase access token a request carries itself, instead of in a cookie:
 * how the native app signs its API calls (ADR-031). Verified exactly as a
 * cookie's token is, so holding one proves nothing until `getClaims` says so.
 */
export function bearerToken(headers: Pick<Headers, "get">): string | null {
  return headers.get("authorization")?.match(/^Bearer +(\S+)$/i)?.[1] ?? null;
}
