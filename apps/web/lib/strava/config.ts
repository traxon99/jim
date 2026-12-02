/**
 * Strava's app credentials and the secret that encrypts stored tokens
 * (issue #836). Without them the Settings row says Strava isn't set up, like
 * push without VAPID keys. Env var names never reach a response (#504).
 */
export interface StravaConfig {
  clientId: string;
  clientSecret: string;
  tokenKey: string;
}

export function stravaConfig(): StravaConfig | null {
  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  const tokenKey = process.env.STRAVA_TOKEN_KEY;
  if (!clientId || !clientSecret || !tokenKey) return null;
  return { clientId, clientSecret, tokenKey };
}

/**
 * Posting also needs a scheduler, which delivers each post as its own retried
 * job: QStash (with its signing keys, to verify the callback), or the
 * self-hosted Postgres scheduler (#897).
 */
export function stravaPostingConfigured(): boolean {
  if (stravaConfig() === null) return false;
  if (process.env.QSTASH_TOKEN) {
    return (
      Boolean(process.env.QSTASH_CURRENT_SIGNING_KEY) &&
      Boolean(process.env.QSTASH_NEXT_SIGNING_KEY)
    );
  }
  return Boolean(process.env.JIM_SCHEDULER_SECRET);
}

/** QStash's callback for one workout's post, built from the request URL like the push fire routes. */
export function stravaPostUrl(requestUrl: string): string {
  return new URL("/api/strava/post", requestUrl).href;
}

export interface StravaPostPayload {
  userId: string;
  sessionId: string;
  /** Re-send an edited workout's name and description to its activity (issue #882). */
  update?: true;
}

export function isStravaPostPayload(body: unknown): body is StravaPostPayload {
  if (typeof body !== "object" || body === null) return false;
  const { userId, sessionId, update } = body as Record<string, unknown>;
  return (
    (update === undefined || update === true) &&
    typeof userId === "string" &&
    userId.length > 0 &&
    typeof sessionId === "string" &&
    sessionId.length > 0
  );
}
