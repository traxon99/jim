import { GARMIN_DEVICE_ID, type GarminActivityKind, type GarminDay, matchWorkout } from "@jim/core";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import type { DbOrTx } from "./client";
import {
  bodyMeasurements,
  garminActivities,
  garminConnections,
  garminDays,
  sessions,
} from "./schema";

// Garmin reads and matching shared by the web app and the MCP server (issue
// #966). These tables have no RLS policies, so every call runs on the
// server's own connection and `userId` must already be verified.

/** The name of the last Garmin device that recorded an activity: health data carries none. */
export async function garminDeviceName(db: DbOrTx, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ deviceName: garminActivities.deviceName })
    .from(garminActivities)
    .where(and(eq(garminActivities.userId, userId), isNotNull(garminActivities.deviceName)))
    .orderBy(desc(garminActivities.startedAt))
    .limit(1);
  return row?.deviceName ?? null;
}

/** How far around an activity a workout can start and still overlap it. */
const MATCH_REACH_MS = 24 * 60 * 60_000;
/** Unmatched activities looked at per call; older ones had their chance. */
const MATCH_BATCH = 50;

/**
 * Ties activities to the workouts they were recorded during. Either can reach
 * the server first (the band syncs late, the phone was offline), so this runs
 * when data arrives and again when it's read. An activity whose workout was
 * deleted is freed; one the user matched by hand is left alone.
 */
export async function matchGarminActivities(db: DbOrTx, userId: string): Promise<void> {
  await db
    .update(garminActivities)
    .set({ sessionId: null, matchedByUser: false })
    .where(
      and(
        eq(garminActivities.userId, userId),
        inArray(
          garminActivities.sessionId,
          db
            .select({ id: sessions.id })
            .from(sessions)
            .where(and(eq(sessions.userId, userId), isNotNull(sessions.deletedAt))),
        ),
      ),
    );
  const open = await db
    .select({
      id: garminActivities.id,
      kind: garminActivities.kind,
      startedAt: garminActivities.startedAt,
      durationSeconds: garminActivities.durationSeconds,
    })
    .from(garminActivities)
    .where(
      and(
        eq(garminActivities.userId, userId),
        isNull(garminActivities.sessionId),
        isNull(garminActivities.removedAt),
        eq(garminActivities.matchedByUser, false),
      ),
    )
    .orderBy(desc(garminActivities.startedAt))
    .limit(MATCH_BATCH);
  const newest = open[0];
  const oldest = open.at(-1);
  if (!newest || !oldest) return;
  const workouts = await db
    .select({ id: sessions.id, startedAt: sessions.startedAt, endedAt: sessions.endedAt })
    .from(sessions)
    .leftJoin(garminActivities, eq(garminActivities.sessionId, sessions.id))
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.deletedAt),
        isNull(garminActivities.id),
        gte(sessions.startedAt, new Date(oldest.startedAt.getTime() - MATCH_REACH_MS)),
        lte(sessions.startedAt, new Date(newest.startedAt.getTime() + 7 * MATCH_REACH_MS)),
      ),
    );
  let free = workouts.flatMap((w) => (w.endedAt ? [{ ...w, endedAt: w.endedAt }] : []));
  for (const activity of open) {
    const workout = matchWorkout({ ...activity, kind: activity.kind as GarminActivityKind }, free);
    if (!workout) continue;
    free = free.filter((other) => other.id !== workout.id);
    await db
      .update(garminActivities)
      .set({ sessionId: workout.id })
      .where(and(eq(garminActivities.id, activity.id), isNull(garminActivities.sessionId)));
  }
}

const SUMMARY = {
  id: garminActivities.id,
  kind: garminActivities.kind,
  startedAt: garminActivities.startedAt,
  durationSeconds: garminActivities.durationSeconds,
  averageHeartRate: garminActivities.averageHeartRate,
  maxHeartRate: garminActivities.maxHeartRate,
  calories: garminActivities.calories,
  distanceMeters: garminActivities.distanceMeters,
  deviceName: garminActivities.deviceName,
  sessionId: garminActivities.sessionId,
};

export type GarminActivitySummary = Omit<
  Pick<typeof garminActivities.$inferSelect, keyof typeof SUMMARY>,
  "kind"
> & { kind: GarminActivityKind };

/** Activities still in Jim, newest first, without their samples. */
export async function listGarminActivities(
  db: DbOrTx,
  userId: string,
  options: { from?: Date; before?: Date; limit: number },
): Promise<GarminActivitySummary[]> {
  const rows = await db
    .select(SUMMARY)
    .from(garminActivities)
    .where(
      and(
        eq(garminActivities.userId, userId),
        isNull(garminActivities.removedAt),
        options.from ? gte(garminActivities.startedAt, options.from) : undefined,
        options.before ? lt(garminActivities.startedAt, options.before) : undefined,
      ),
    )
    .orderBy(desc(garminActivities.startedAt))
    .limit(options.limit);
  return rows as GarminActivitySummary[];
}

/** One activity with its samples, by its own id or the workout it belongs to. */
export async function getGarminActivity(
  db: DbOrTx,
  userId: string,
  by: { id: string } | { sessionId: string },
) {
  const [row] = await db
    .select({ ...SUMMARY, samples: garminActivities.samples })
    .from(garminActivities)
    .where(
      and(
        eq(garminActivities.userId, userId),
        isNull(garminActivities.removedAt),
        "id" in by ? eq(garminActivities.id, by.id) : eq(garminActivities.sessionId, by.sessionId),
      ),
    )
    .orderBy(desc(garminActivities.durationSeconds))
    .limit(1);
  return row ? { ...row, kind: row.kind as GarminActivityKind } : null;
}

/**
 * Puts an activity on a workout, or takes it off one (`sessionId` null).
 * Either is the user's word, so matching by time won't change it again. The
 * workout's previous activity, if any, comes off. False when the activity or
 * workout isn't the user's.
 */
export async function setGarminActivityWorkout(
  db: DbOrTx,
  userId: string,
  activityId: string,
  sessionId: string | null,
): Promise<boolean> {
  if (sessionId) {
    const [session] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.deletedAt)),
      );
    if (!session) return false;
  }
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(garminActivities)
      .set({ sessionId, matchedByUser: true })
      .where(
        and(
          eq(garminActivities.id, activityId),
          eq(garminActivities.userId, userId),
          isNull(garminActivities.removedAt),
        ),
      )
      .returning({ id: garminActivities.id });
    if (rows.length === 0) return false;
    if (sessionId) {
      await tx
        .update(garminActivities)
        .set({ sessionId: null, matchedByUser: true })
        .where(
          and(
            eq(garminActivities.userId, userId),
            eq(garminActivities.sessionId, sessionId),
            sql`${garminActivities.id} <> ${activityId}`,
          ),
        );
    }
    return true;
  });
}

/** "Remove from Jim": hides the activity for good and forgets what it measured. */
export async function removeGarminActivity(
  db: DbOrTx,
  userId: string,
  activityId: string,
): Promise<boolean> {
  const rows = await db
    .update(garminActivities)
    .set({
      removedAt: new Date(),
      sessionId: null,
      samples: null,
      averageHeartRate: null,
      maxHeartRate: null,
      calories: null,
      distanceMeters: null,
    })
    .where(
      and(
        eq(garminActivities.id, activityId),
        eq(garminActivities.userId, userId),
        isNull(garminActivities.removedAt),
      ),
    )
    .returning({ id: garminActivities.id });
  return rows.length > 0;
}

/** Garmin's days from `from` (YYYY-MM-DD) on, oldest first. */
export async function listGarminDays(
  db: DbOrTx,
  userId: string,
  from: string,
): Promise<GarminDay[]> {
  return db
    .select({
      day: garminDays.day,
      sleepSeconds: garminDays.sleepSeconds,
      deepSeconds: garminDays.deepSeconds,
      lightSeconds: garminDays.lightSeconds,
      remSeconds: garminDays.remSeconds,
      awakeSeconds: garminDays.awakeSeconds,
      sleepSpans: garminDays.sleepSpans,
      hrv: garminDays.hrv,
      restingHeartRate: garminDays.restingHeartRate,
      bodyBattery: garminDays.bodyBattery,
    })
    .from(garminDays)
    .where(and(eq(garminDays.userId, userId), gte(garminDays.day, from)))
    .orderBy(garminDays.day);
}

/**
 * What a switch change does to a personal API key's pulls (#972): nothing
 * arrives by itself there, so data switched on needs its history, and the
 * next pull starts over. When it may ask again (`pull_started_at`) stays.
 */
export function garminStartOver(change: {
  workoutHeartRate?: boolean;
  readiness?: boolean;
  bodyweight?: boolean;
  cardioKinds?: readonly string[];
}): { pulledAt?: null } {
  const on =
    change.workoutHeartRate ||
    change.readiness ||
    change.bodyweight ||
    (change.cardioKinds?.length ?? 0) > 0;
  return on ? { pulledAt: null } : {};
}

export async function getGarminConnection(db: DbOrTx, userId: string) {
  const [row] = await db
    .select()
    .from(garminConnections)
    .where(eq(garminConnections.userId, userId));
  return row ?? null;
}

/**
 * Everything Garmin sent for this user. Weigh-ins are bodyweight entries on
 * the phone too, so those are tombstoned for sync to carry; one the user has
 * since edited is theirs (its `device_id` changed) and stays.
 */
export async function deleteGarminData(db: DbOrTx, userId: string): Promise<void> {
  await db.delete(garminActivities).where(eq(garminActivities.userId, userId));
  await db.delete(garminDays).where(eq(garminDays.userId, userId));
  const now = new Date();
  // The row stays so phones learn of the deletion, but the weight itself goes.
  await db
    .update(bodyMeasurements)
    .set({ value: "0", deletedAt: now, updatedAt: now, serverSeq: sql`nextval('sync_seq')` })
    .where(
      and(
        eq(bodyMeasurements.userId, userId),
        eq(bodyMeasurements.deviceId, GARMIN_DEVICE_ID),
        isNull(bodyMeasurements.deletedAt),
      ),
    );
}
