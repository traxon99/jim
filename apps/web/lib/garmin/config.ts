import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Garmin's app credentials, the secret that encrypts stored tokens, and the
 * secret in the webhook's address (issue #966). Without all four, Settings
 * says Garmin isn't set up. Env var names never reach a response (#504).
 */
export interface GarminConfig {
  clientId: string;
  clientSecret: string;
  tokenKey: string;
  webhookSecret: string;
}

export function garminConfig(): GarminConfig | null {
  const clientId = process.env.GARMIN_CLIENT_ID;
  const clientSecret = process.env.GARMIN_CLIENT_SECRET;
  const tokenKey = process.env.GARMIN_TOKEN_KEY;
  const webhookSecret = process.env.GARMIN_WEBHOOK_SECRET;
  if (!clientId || !clientSecret || !tokenKey || !webhookSecret) return null;
  return { clientId, clientSecret, tokenKey, webhookSecret };
}

/**
 * Garmin doesn't sign its notifications, so the address it was given carries
 * the proof. Hashed first, so the comparison takes the same time for any guess.
 */
export function isWebhookSecret(given: string, config: GarminConfig): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(config.webhookSecret));
}
