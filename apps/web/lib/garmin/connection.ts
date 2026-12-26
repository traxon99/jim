import { serviceDb } from "@/lib/db/user-scoped";
import { decryptToken, encryptToken } from "@/lib/strava/crypto";
import { garminConnections, getGarminConnection } from "@jim/db";
import { and, eq, ne } from "drizzle-orm";
import { GarminApiError, type GarminTokens, refreshTokens } from "./client";
import type { GarminConfig } from "./config";

// The server's own connection reaches garmin_connections: it has RLS and no
// policies, so tokens never leave the server (ADR-030). Callers verify the
// signed-in user (or the webhook's secret) first.

/** Renewed when the refresh token has less than this left, so a quiet account never lapses. */
const RENEW_BEFORE_MS = 45 * 24 * 60 * 60_000;

function sealed(tokens: GarminTokens, config: GarminConfig) {
  return {
    accessTokenEnc: encryptToken(tokens.accessToken, config.tokenKey),
    refreshTokenEnc: encryptToken(tokens.refreshToken, config.tokenKey),
    expiresAt: tokens.expiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt,
    signedOutAt: null,
  };
}

/** False when the Garmin account already belongs to another Jim account. */
export async function saveGarminConnection(
  userId: string,
  garminUserId: string,
  tokens: GarminTokens,
  config: GarminConfig,
): Promise<boolean> {
  const db = serviceDb();
  const [other] = await db
    .select({ userId: garminConnections.userId })
    .from(garminConnections)
    .where(
      and(eq(garminConnections.garminUserId, garminUserId), ne(garminConnections.userId, userId)),
    );
  if (other) return false;
  const previous = await getGarminConnection(db, userId);
  // A sign-in replaces a personal API key (#972).
  const values = { garminUserId, ...sealed(tokens, config), apiKeyEnc: null };
  // Reconnecting keeps the switches. The Claude consent was for that Garmin
  // account's data, so another account starts without it.
  await db
    .insert(garminConnections)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: garminConnections.userId,
      set:
        previous && previous.garminUserId !== garminUserId
          ? { ...values, claudeConsentAt: null, lastDataAt: null }
          : values,
    });
  return true;
}

export async function markGarminSignedOut(garminUserIds: readonly string[]): Promise<void> {
  for (const garminUserId of garminUserIds) {
    await serviceDb()
      .update(garminConnections)
      .set({
        signedOutAt: new Date(),
        accessTokenEnc: null,
        refreshTokenEnc: null,
        expiresAt: null,
        refreshExpiresAt: null,
      })
      .where(eq(garminConnections.garminUserId, garminUserId));
  }
}

/**
 * A usable access token, renewed when it has run out. Garmin replaces the
 * refresh token on every use, so the row is locked while renewing: two
 * callers at once would otherwise spend the same one and lose the link. Null
 * once Garmin has signed Jim out.
 */
export async function validGarminToken(
  userId: string,
  config: GarminConfig,
  options: { renew?: boolean } = {},
): Promise<string | null> {
  return serviceDb().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(garminConnections)
      .where(eq(garminConnections.userId, userId))
      .for("update");
    if (!row?.accessTokenEnc || !row.refreshTokenEnc) return null;
    const now = Date.now();
    const renewDue =
      options.renew === true &&
      row.refreshExpiresAt !== null &&
      row.refreshExpiresAt.getTime() - now < RENEW_BEFORE_MS;
    if (!renewDue && row.expiresAt && row.expiresAt.getTime() > now) {
      return decryptToken(row.accessTokenEnc, config.tokenKey);
    }
    const refresh = decryptToken(row.refreshTokenEnc, config.tokenKey);
    if (!refresh) return null;
    try {
      const tokens = await refreshTokens(config, refresh);
      await tx
        .update(garminConnections)
        .set(sealed(tokens, config))
        .where(eq(garminConnections.userId, userId));
      return tokens.accessToken;
    } catch (error) {
      if (!(error instanceof GarminApiError) || !error.signedOut) throw error;
      await tx
        .update(garminConnections)
        .set({
          signedOutAt: new Date(),
          accessTokenEnc: null,
          refreshTokenEnc: null,
          expiresAt: null,
          refreshExpiresAt: null,
        })
        .where(eq(garminConnections.userId, userId));
      return null;
    }
  });
}

/** Keeps a link alive while data flows: Garmin's refresh token lasts about 90 days. */
export async function keepGarminLinksAlive(
  userIds: readonly string[],
  config: GarminConfig,
): Promise<void> {
  for (const userId of userIds) {
    const row = await getGarminConnection(serviceDb(), userId);
    if (!row?.refreshExpiresAt || row.refreshExpiresAt.getTime() - Date.now() >= RENEW_BEFORE_MS) {
      continue;
    }
    await validGarminToken(userId, config, { renew: true });
  }
}
