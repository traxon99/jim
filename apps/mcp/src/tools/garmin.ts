import {
  GARMIN_CARDIO_KINDS,
  GARMIN_KIND_LABELS,
  type GarminCardioKind,
  READINESS_WINDOW_DAYS,
  dayKey,
  exerciseDisplayName,
  garminSource,
  heartRateByLift,
  isValidTimeZone,
  readinessFor,
  resolveCurrentRows,
  setsLoggedLive,
} from "@jim/core";
import {
  type DbOrTx,
  type GarminActivitySummary,
  exercises,
  garminConnections,
  garminDeviceName,
  getGarminActivity,
  getGarminConnection,
  listGarminActivities,
  listGarminDays,
  matchGarminActivities,
  removeGarminActivity,
  sessionExercises,
  sessions,
  setGarminActivityWorkout,
  sets,
  users,
} from "@jim/db";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUser } from "../context.js";

/**
 * Garmin (issue #966, ADR-030). Connecting, disconnecting and "Share Garmin
 * data with Claude" are the user's to do in the app: Garmin asks for their
 * explicit consent before its data reaches an AI, so nothing here can turn it
 * on, and every read of Garmin data refuses without it. The Garmin tables
 * have no RLS policies, so these run on the server's own connection, always
 * scoped by the verified user id.
 */

const NOT_CONNECTED =
  "Garmin isn't connected. Connect it in the app: Settings → Connections → Garmin Connect.";
const NOT_SHARED =
  "The user hasn't shared Garmin data with Claude. They can turn it on in the app: Settings → Connections → Garmin Connect → Share Garmin data with Claude.";

async function requireShared(context: UserContext) {
  const connection = await getGarminConnection(context.db, context.userId);
  if (!connection) throw new Error(NOT_CONNECTED);
  if (!connection.claudeConsentAt) throw new Error(NOT_SHARED);
  return connection;
}

class Rollback<T> extends Error {
  constructor(readonly result: T) {
    super("dry run rolled back");
  }
}

/** `withUserWrite` for tables only the server's own connection can reach. */
async function serverWrite<T extends object>(
  context: UserContext,
  dryRun: boolean,
  write: (tx: DbOrTx) => Promise<T>,
): Promise<T & { dryRun: boolean }> {
  try {
    const result = await context.db.transaction(async (tx) => {
      const written = await write(tx);
      if (dryRun) throw new Rollback(written);
      return written;
    });
    return { ...result, dryRun: false };
  } catch (error) {
    if (error instanceof Rollback) return { ...(error.result as T), dryRun: true };
    throw error;
  }
}

function activityView(activity: GarminActivitySummary) {
  return {
    id: activity.id,
    type: GARMIN_KIND_LABELS[activity.kind],
    source: garminSource(activity.deviceName),
    startedAt: activity.startedAt.toISOString(),
    durationSeconds: activity.durationSeconds,
    distanceMeters: activity.distanceMeters,
    averageHeartRate: activity.averageHeartRate,
    maxHeartRate: activity.maxHeartRate,
    calories: activity.calories,
    workoutId: activity.sessionId,
  };
}

export async function getGarminStatus(context: UserContext) {
  const connection = await getGarminConnection(context.db, context.userId);
  if (!connection) return { connected: false as const };
  return {
    connected: connection.signedOutAt === null,
    signedOutAt: connection.signedOutAt?.toISOString() ?? null,
    device: garminSource(await garminDeviceName(context.db, context.userId)),
    lastDataAt: connection.lastDataAt?.toISOString() ?? null,
    workoutHeartRate: connection.workoutHeartRate,
    readiness: connection.readiness,
    cardioTypes: connection.cardioKinds,
    bodyweight: connection.bodyweight,
    sharedWithClaude: connection.claudeConsentAt !== null,
  };
}

export async function getReadiness(context: UserContext) {
  const connection = await requireShared(context);
  if (!connection.readiness) throw new Error("Readiness is off in the app's Garmin settings.");
  const [user] = await withUser(context, (tx) =>
    tx.select({ timeZone: users.timeZone }).from(users).where(eq(users.id, context.userId)),
  );
  const zone = user?.timeZone && isValidTimeZone(user.timeZone) ? user.timeZone : "UTC";
  const now = Date.now();
  const today = dayKey(new Date(now), zone);
  const from = dayKey(new Date(now - READINESS_WINDOW_DAYS * 86_400_000), zone);
  const days = await listGarminDays(context.db, context.userId, from);
  return {
    source: garminSource(await garminDeviceName(context.db, context.userId)),
    today,
    readiness: readinessFor(days, today),
    // The stage-by-stage timeline is only for the phone's chart.
    days: days.map(({ sleepSpans: _spans, ...day }) => day),
  };
}

export async function getGarminActivities(
  context: UserContext,
  input: { from?: string; to?: string; limit?: number },
) {
  await requireShared(context);
  await matchGarminActivities(context.db, context.userId);
  const limit = input.limit ?? 50;
  const rows = await listGarminActivities(context.db, context.userId, {
    from: input.from ? new Date(input.from) : undefined,
    before: input.to ? new Date(input.to) : undefined,
    limit: limit + 1,
  });
  return { activities: rows.slice(0, limit).map(activityView), hasMore: rows.length > limit };
}

export async function getWorkoutHeartRate(context: UserContext, input: { workoutId: string }) {
  await requireShared(context);
  const workout = await withUser(context, async (tx) => {
    const [session] = await tx
      .select({ id: sessions.id, name: sessions.name, startedAt: sessions.startedAt })
      .from(sessions)
      .where(and(eq(sessions.id, input.workoutId), isNull(sessions.deletedAt)));
    if (!session) throw new Error("Workout not found.");
    const items = await tx
      .select({ id: sessionExercises.id, name: exercises.name })
      .from(sessionExercises)
      .innerJoin(exercises, eq(exercises.id, sessionExercises.exerciseId))
      .where(and(eq(sessionExercises.sessionId, session.id), isNull(sessionExercises.deletedAt)))
      .orderBy(asc(sessionExercises.position));
    const rows = items.length
      ? await tx
          .select()
          .from(sets)
          .where(
            inArray(
              sets.sessionExerciseId,
              items.map((item) => item.id),
            ),
          )
      : [];
    return { session, items, rows };
  });
  await matchGarminActivities(context.db, context.userId);
  const activity = await getGarminActivity(context.db, context.userId, {
    sessionId: workout.session.id,
  });
  if (!activity) return { workoutId: workout.session.id, heartRate: null };
  const live = setsLoggedLive(
    resolveCurrentRows(workout.rows).filter((set) => !set.deletedAt),
    workout.rows,
  );
  const { lifts } = heartRateByLift(
    activity.samples ?? [],
    activity.startedAt,
    workout.session.startedAt,
    live.map((set) => ({ key: set.sessionExerciseId, completedAt: set.completedAt })),
  );
  const byLift = new Map(lifts.map((lift) => [lift.key, lift]));
  return {
    workoutId: workout.session.id,
    heartRate: {
      ...activityView(activity),
      lifts: workout.items.flatMap((item) => {
        const lift = byLift.get(item.id);
        return lift
          ? [{ exercise: exerciseDisplayName(item), average: lift.average, max: lift.max }]
          : [];
      }),
    },
  };
}

export interface UpdateGarminSettingsInput {
  workoutHeartRate?: boolean;
  readiness?: boolean;
  bodyweight?: boolean;
  cardioTypes?: GarminCardioKind[];
  /** Only ever off: turning it on is the user's own tap. */
  shareWithClaude?: false;
  dryRun?: boolean;
}

export async function updateGarminSettings(context: UserContext, input: UpdateGarminSettingsInput) {
  const { cardioTypes, shareWithClaude, dryRun, ...switches } = input;
  const patch = {
    ...Object.fromEntries(Object.entries(switches).filter(([, value]) => value !== undefined)),
    ...(cardioTypes
      ? { cardioKinds: GARMIN_CARDIO_KINDS.filter((kind) => cardioTypes.includes(kind)) }
      : {}),
    ...(shareWithClaude === false ? { claudeConsentAt: null } : {}),
  };
  if (Object.keys(patch).length === 0) throw new Error("Nothing to change.");
  // With a personal API key (#972) the next pull starts over, for the history of what was turned on.
  const dataChanged = Object.keys(patch).some((name) => name !== "claudeConsentAt");
  const startOver = dataChanged ? { pulledAt: null, pullStartedAt: null } : {};
  return serverWrite(context, dryRun ?? false, async (tx) => {
    const [row] = await tx
      .update(garminConnections)
      .set({ ...patch, ...startOver })
      .where(eq(garminConnections.userId, context.userId))
      .returning();
    if (!row) throw new Error(NOT_CONNECTED);
    return {
      workoutHeartRate: row.workoutHeartRate,
      readiness: row.readiness,
      cardioTypes: row.cardioKinds,
      bodyweight: row.bodyweight,
      sharedWithClaude: row.claudeConsentAt !== null,
    };
  });
}

export async function setGarminActivityWorkoutTool(
  context: UserContext,
  input: { activityId: string; workoutId: string | null; dryRun?: boolean },
) {
  await requireShared(context);
  return serverWrite(context, input.dryRun ?? false, async (tx) => {
    const done = await setGarminActivityWorkout(
      tx,
      context.userId,
      input.activityId,
      input.workoutId,
    );
    if (!done) throw new Error("Activity or workout not found.");
    const activity = await getGarminActivity(tx, context.userId, { id: input.activityId });
    return { activity: activity && activityView(activity) };
  });
}

export async function removeGarminActivityTool(
  context: UserContext,
  input: { activityId: string; dryRun?: boolean },
) {
  await requireShared(context);
  return serverWrite(context, input.dryRun ?? true, async (tx) => {
    const activity = await getGarminActivity(tx, context.userId, { id: input.activityId });
    if (!activity) throw new Error("Activity not found.");
    await removeGarminActivity(tx, context.userId, input.activityId);
    return { removed: activityView(activity) };
  });
}
