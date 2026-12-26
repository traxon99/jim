import { createHash } from "node:crypto";
import { serviceDb } from "@/lib/db/user-scoped";
import { decryptToken, encryptToken } from "@/lib/strava/crypto";
import {
  type GarminItem,
  dayKey,
  garminSamples,
  isValidTimeZone,
  personalActivities,
  personalDailies,
  personalHrv,
  personalSleeps,
  personalWeighIns,
} from "@jim/core";
import {
  garminActivities,
  garminConnections,
  garminKeyAttempts,
  getGarminConnection,
  users,
} from "@jim/db";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { GarminApiError } from "./client";
import { fitFromZip, readFit } from "./fit";
import { ingestFor } from "./ingest";
import { type PersonalToken, personalFile, personalGet, personalToken } from "./personal-client";

// Connecting with the user's own Garmin personal API key (issue #972), for
// as long as Jim has no approved Garmin app and for anyone who prefers it.
// Garmin pushes nothing for these keys, so Jim asks when the app is opened.
// Callers verify the signed-in user first; the key never leaves the server.

const DAY_MS = 86_400_000;
/** The first pull's reach before today: enough for readiness, within Garmin's 31 days a request. */
const HISTORY_DAYS = 29;
/** Later pulls look back this far: Garmin rewrites a night or a day after late syncs. */
const OVERLAP_DAYS = 2;
/** Between pulls the app starts by itself, and ones the user asks for. */
const PULL_GAP_MS = 5 * 60_000;
const FORCED_GAP_MS = 15_000;
const KEY_ATTEMPTS_PER_HOUR = 10;
const ACTIVITY_PAGE = 99;
const MAX_ACTIVITY_PAGES = 5;
/** Activity files fetched per pull; the rest come with the next one. */
const FILES_PER_PULL = 12;
const FILES_AT_ONCE = 3;
/** No more files are started this long into a pull, well inside the route's 60 seconds. */
const FILES_UNTIL_MS = 30_000;

/** The secret that seals keys, or null when this server has none. */
export function personalSealKey(): string | null {
  return process.env.GARMIN_TOKEN_KEY || null;
}

/** Whether a connection's `garmin_user_id` is a personal key's rather than a sign-in's. */
export function isPersonalConnection(garminUserId: string): boolean {
  return garminUserId.startsWith("personal:");
}

/** Counts a try at a key; false once there have been too many this hour (#504). */
export async function claimKeyAttempt(userId: string): Promise<boolean> {
  const lapsed = sql`${garminKeyAttempts.windowStartedAt} < now() - interval '1 hour'`;
  const [row] = await serviceDb()
    .insert(garminKeyAttempts)
    .values({ userId })
    .onConflictDoUpdate({
      target: garminKeyAttempts.userId,
      set: {
        attempts: sql`case when ${lapsed} then 1 else ${garminKeyAttempts.attempts} + 1 end`,
        windowStartedAt: sql`case when ${lapsed} then now() else ${garminKeyAttempts.windowStartedAt} end`,
      },
    })
    .returning({ attempts: garminKeyAttempts.attempts });
  return (row?.attempts ?? 1) <= KEY_ATTEMPTS_PER_HOUR;
}

function sealedToken(token: PersonalToken, sealKey: string) {
  return {
    accessTokenEnc: encryptToken(token.accessToken, sealKey),
    expiresAt: token.expiresAt,
  };
}

/** Checks a key with Garmin and keeps it. Throws GarminApiError when Garmin won't take it. */
export async function savePersonalKey(userId: string, key: string, sealKey: string): Promise<void> {
  const token = await personalToken(key);
  const settings = (await personalGet(
    token.accessToken,
    "/userprofile-service/userprofile/settings",
  )) as { displayName?: unknown } | null;
  if (typeof settings?.displayName !== "string" || !settings.displayName) {
    throw new GarminApiError(502, "Garmin sent no account name");
  }
  // Garmin gives no account id here. A fingerprint of the account's name is
  // enough to notice a key for a different account.
  const account = createHash("sha256").update(settings.displayName).digest("hex").slice(0, 16);
  const garminUserId = `personal:${userId}:${account}`;
  const db = serviceDb();
  const previous = await getGarminConnection(db, userId);
  const values = {
    garminUserId,
    ...sealedToken(token, sealKey),
    apiKeyEnc: encryptToken(key, sealKey),
    refreshTokenEnc: null,
    refreshExpiresAt: null,
    signedOutAt: null,
    pullStartedAt: null,
    pulledAt: null,
  };
  await db
    .insert(garminConnections)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: garminConnections.userId,
      // Consent was for the other account's data (see saveGarminConnection).
      set:
        previous && previous.garminUserId !== garminUserId
          ? { ...values, claudeConsentAt: null, lastDataAt: null }
          : values,
    });
}

type Connection = NonNullable<Awaited<ReturnType<typeof getGarminConnection>>>;

/** A usable token, or null when the key has expired or was deleted at Garmin. */
async function usableToken(connection: Connection, sealKey: string): Promise<string | null> {
  const { userId, accessTokenEnc, expiresAt, apiKeyEnc } = connection;
  if (accessTokenEnc && expiresAt && expiresAt.getTime() > Date.now()) {
    const token = decryptToken(accessTokenEnc, sealKey);
    if (token) return token;
  }
  const key = apiKeyEnc && decryptToken(apiKeyEnc, sealKey);
  // Only this key's row: the user may be entering a new one right now.
  const sameKey = and(
    eq(garminConnections.userId, userId),
    apiKeyEnc ? eq(garminConnections.apiKeyEnc, apiKeyEnc) : isNull(garminConnections.apiKeyEnc),
  );
  try {
    if (key) {
      const token = await personalToken(key);
      await serviceDb().update(garminConnections).set(sealedToken(token, sealKey)).where(sameKey);
      return token.accessToken;
    }
  } catch (error) {
    if (!(error instanceof GarminApiError) || !error.signedOut) throw error;
  }
  await serviceDb()
    .update(garminConnections)
    .set({ signedOutAt: new Date(), apiKeyEnc: null, accessTokenEnc: null, expiresAt: null })
    .where(sameKey);
  return null;
}

export type PullResult = "pulled" | "skipped" | "signedOut" | "failed";

/**
 * Asks Garmin for everything the user's switches want since the last pull.
 * Spaced out in Postgres, so several phones and tabs share one allowance.
 */
export async function pullPersonal(
  userId: string,
  sealKey: string,
  { forced = false }: { forced?: boolean } = {},
): Promise<PullResult> {
  const db = serviceDb();
  const startedAt = new Date();
  const since = new Date(startedAt.getTime() - (forced ? FORCED_GAP_MS : PULL_GAP_MS));
  const [connection] = await db
    .update(garminConnections)
    .set({ pullStartedAt: startedAt })
    .where(
      and(
        eq(garminConnections.userId, userId),
        isNotNull(garminConnections.apiKeyEnc),
        or(isNull(garminConnections.pullStartedAt), lt(garminConnections.pullStartedAt, since)),
      ),
    )
    .returning();
  if (!connection) return "skipped";

  const [user] = await db
    .select({ timeZone: users.timeZone })
    .from(users)
    .where(eq(users.id, userId));
  const zone = user?.timeZone && isValidTimeZone(user.timeZone) ? user.timeZone : "UTC";
  const earliest = startedAt.getTime() - HISTORY_DAYS * DAY_MS;
  const from = connection.pulledAt
    ? Math.max(earliest, connection.pulledAt.getTime() - OVERLAP_DAYS * DAY_MS)
    : earliest;
  const range = { from: dayKey(new Date(from), zone), to: dayKey(startedAt, zone) };

  try {
    const token = await usableToken(connection, sealKey);
    if (!token) return "signedOut";
    const results = await Promise.allSettled(reads(connection, token, range));
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason as unknown] : [],
    );
    for (const failure of failures) console.error("[garmin] a personal API read failed:", failure);
    if (failures.some((failure) => failure instanceof GarminApiError && failure.status === 401)) {
      // The token went early; the next pull asks for another with the key.
      await db
        .update(garminConnections)
        .set({ accessTokenEnc: null, expiresAt: null })
        .where(stillThis(connection));
    }
    if (results.length > 0 && failures.length === results.length) return "failed";
    const items = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    const current = await db.transaction(async (tx) => {
      // Disconnecting deletes this row, and waits for the lock: "delete data"
      // then removes all of this instead of racing it. Read again because the
      // user may have disconnected or changed a switch while Garmin answered.
      const [row] = await tx
        .select()
        .from(garminConnections)
        .where(stillThis(connection))
        .for("key share");
      if (row) await ingestFor(row, items);
      return row;
    });
    if (!current) return "skipped";
    await pullFiles(current, token, new Date(earliest), startedAt.getTime() + FILES_UNTIL_MS);
    if (failures.length === 0) {
      await db
        .update(garminConnections)
        .set({ pulledAt: startedAt })
        // Data switched on after this pull chose what to ask for still needs its history.
        .where(
          and(
            stillThis(connection),
            eq(garminConnections.workoutHeartRate, connection.workoutHeartRate),
            eq(garminConnections.readiness, connection.readiness),
            eq(garminConnections.bodyweight, connection.bodyweight),
            eq(garminConnections.cardioKinds, connection.cardioKinds),
          ),
        );
    }
    return "pulled";
  } catch (error) {
    if (!(error instanceof GarminApiError)) throw error;
    console.error("[garmin] a personal API pull failed:", error);
    return "failed";
  }
}

const stillThis = (connection: Connection) =>
  and(
    eq(garminConnections.userId, connection.userId),
    eq(garminConnections.garminUserId, connection.garminUserId),
    isNotNull(garminConnections.apiKeyEnc),
  );

/** The requests the user's switches call for, and nothing they turned off. */
function reads(
  connection: Connection,
  token: string,
  { from, to }: { from: string; to: string },
): Promise<GarminItem[]>[] {
  const days = `startDate=${from}&endDate=${to}`;
  const get = (path: string) => personalGet(token, path);
  const wanted: Promise<GarminItem[]>[] = [];
  if (connection.workoutHeartRate || connection.cardioKinds.length > 0) {
    wanted.push(activitiesSince(token, days));
  }
  if (connection.readiness) {
    wanted.push(
      get(`/sleep-service/sleep/dailySleepSummariesByDate?${days}`).then(personalSleeps),
      get(`/hrv-service/hrv/daily/${from}/${to}`).then(personalHrv),
      get(`/usersummary-service/v2/dailysummaries?${days}`).then(personalDailies),
    );
  }
  if (connection.bodyweight) {
    wanted.push(
      get(`/weight-service/weight/range/${from}/${to}?includeAll=true`).then(personalWeighIns),
    );
  }
  return wanted;
}

async function activitiesSince(token: string, days: string): Promise<GarminItem[]> {
  const all: GarminItem[] = [];
  for (let page = 0; page < MAX_ACTIVITY_PAGES; page++) {
    const items = personalActivities(
      await personalGet(
        token,
        `/activitylist-service/activities/search/activities?${days}&start=${page * ACTIVITY_PAGE}&limit=${ACTIVITY_PAGE}`,
      ),
    );
    all.push(...items);
    if (items.length < ACTIVITY_PAGE) break;
  }
  return all;
}

/** Heart rate over time for the newest activities still without it, from their files. */
async function pullFiles(
  connection: Connection,
  token: string,
  since: Date,
  until: number,
): Promise<void> {
  const db = serviceDb();
  const kinds = [
    ...connection.cardioKinds,
    ...(connection.workoutHeartRate ? ["strength", "gym"] : []),
  ];
  if (kinds.length === 0) return;
  const waiting = await db
    .select({
      id: garminActivities.id,
      activityId: garminActivities.activityId,
      startedAt: garminActivities.startedAt,
    })
    .from(garminActivities)
    .where(
      and(
        eq(garminActivities.userId, connection.userId),
        inArray(garminActivities.kind, kinds),
        isNull(garminActivities.samples),
        isNull(garminActivities.removedAt),
        gte(garminActivities.startedAt, since),
      ),
    )
    .orderBy(desc(garminActivities.startedAt))
    .limit(FILES_PER_PULL);
  for (let at = 0; at < waiting.length && Date.now() < until; at += FILES_AT_ONCE) {
    const files = await Promise.allSettled(
      waiting.slice(at, at + FILES_AT_ONCE).map(async (activity) => {
        const { records, deviceName } = await readActivityFile(token, activity.activityId);
        const start = Math.floor(activity.startedAt.getTime() / 1000);
        // No samples is kept as an empty list, so the file isn't fetched again.
        const samples = garminSamples(records, start) ?? [];
        await db
          .update(garminActivities)
          .set({ samples, ...(deviceName ? { deviceName } : {}) })
          .where(and(eq(garminActivities.id, activity.id), isNull(garminActivities.removedAt)));
      }),
    );
    const errors = files.flatMap((file) =>
      file.status === "rejected" ? [file.reason as unknown] : [],
    );
    for (const error of errors) console.error("[garmin] fetching an activity file failed:", error);
    // Busy, unreachable or signed out: no use asking for more now, and the
    // next pull tries again. One file Garmin can't give holds up no others.
    if (errors.some((e) => !(e instanceof GarminApiError) || [0, 401, 429].includes(e.status))) {
      return;
    }
  }
}

async function readActivityFile(token: string, activityId: string) {
  try {
    const fit = fitFromZip(await personalFile(token, activityId));
    if (fit) return readFit(fit);
  } catch (error) {
    // Typed in by hand, or its file was deleted: there is nothing to come back for.
    if (!(error instanceof GarminApiError) || ![404, 410].includes(error.status)) throw error;
  }
  return { records: [], deviceName: null };
}
