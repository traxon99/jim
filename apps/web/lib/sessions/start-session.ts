import { mutate } from "@/lib/db/mutate";
import {
  type JimDatabase,
  type RoutineExerciseRow,
  type SessionExerciseRow,
  type SessionRow,
  db,
} from "@/lib/db/schema";
import { getDeviceId } from "@/lib/sync/engine";
import {
  type SessionIntensity,
  dayKey,
  isWarmupExercise,
  parsePlateauConfig,
  planSessionExercises,
  plateauWorkoutLift,
  uuidv7,
} from "@jim/core";

export async function startEmptySession(
  userId: string,
  database: JimDatabase = db,
  name: string | null = null,
): Promise<string> {
  const deviceId = await getDeviceId(database);
  const now = new Date();
  const session: SessionRow = {
    id: uuidv7(),
    userId,
    routineId: null,
    name,
    startedAt: now,
    endedAt: null,
    notes: null,
    bodyweight: null,
    intensity: null,
    gymId: null,
    deviceId,
    updatedAt: now,
    deletedAt: null,
    serverSeq: 0,
  };
  await mutate("sessions", session, database);
  return session.id;
}

/**
 * Clones a routine's exercises onto a fresh session (targets stay on the
 * routine; see routine-detail.tsx for the source data). A linked warm-up
 * routine's exercises are prepended and any warm-up exercises grouped at
 * the start (issue #59, see planSessionExercises).
 */
export async function startSessionFromRoutine(
  userId: string,
  routine: { id: string; name: string; warmupRoutineId?: string | null },
  routineExercises: readonly RoutineExerciseRow[],
  database: JimDatabase = db,
  /** The pre-workout sheet's "how hard today?" pick (issue #235); DPR users only. */
  intensity: SessionIntensity | null = null,
  /** The pre-workout sheet's gym pick (issue #454); null for none. */
  gymId: string | null = null,
): Promise<string> {
  const deviceId = await getDeviceId(database);
  const now = new Date();
  const sessionId = uuidv7();

  const session: SessionRow = {
    id: sessionId,
    userId,
    routineId: routine.id,
    name: routine.name,
    startedAt: now,
    endedAt: null,
    notes: null,
    bodyweight: null,
    intensity,
    gymId,
    deviceId,
    updatedAt: now,
    deletedAt: null,
    serverSeq: 0,
  };
  await mutate("sessions", session, database);

  const warmupRoutine = routine.warmupRoutineId
    ? await database.routines.get(routine.warmupRoutineId)
    : undefined;
  const warmupItems =
    warmupRoutine && !warmupRoutine.deletedAt
      ? (
          await database.routineExercises.where("routineId").equals(warmupRoutine.id).toArray()
        ).filter((item) => !item.deletedAt)
      : [];

  // A running plateau rung (issue #914) swaps in its variant or sets its tempo.
  const settings = await database.settings.get("me");
  const plateau = settings?.dprEnabled ? parsePlateauConfig(settings.dprPlateau) : null;
  const today = dayKey(now);
  const inRoutine = new Set(routineExercises.map((item) => item.exerciseId));
  const routineItems = plateau
    ? routineExercises.map((item) => {
        const lift = plateauWorkoutLift(plateau, item.exerciseId, today);
        if (lift.exerciseId !== item.exerciseId && inRoutine.has(lift.exerciseId)) return item;
        return lift.exerciseId === item.exerciseId && lift.tempo === undefined
          ? item
          : { ...item, exerciseId: lift.exerciseId, tempo: lift.tempo ?? item.tempo };
      })
    : routineExercises;

  const exerciseIds = [...new Set([...routineItems, ...warmupItems].map((i) => i.exerciseId))];
  const exercises = await database.exercises.bulkGet(exerciseIds);
  const warmupExerciseIds = new Set(
    exercises.filter((e) => e != null && isWarmupExercise(e)).map((e) => e?.id),
  );

  const plan = planSessionExercises(routineItems, warmupItems, (id) => warmupExerciseIds.has(id));
  for (const { item, position } of plan) {
    const sessionExercise: SessionExerciseRow = {
      id: uuidv7(),
      userId,
      sessionId,
      exerciseId: item.exerciseId,
      position,
      supersetGroup: item.supersetGroup,
      notes: null,
      stickyNote: null,
      restSeconds: null,
      warmupSets: null,
      // The routine's tempo when the workout started (issue #845), so a later
      // routine edit doesn't rewrite this workout's history.
      tempo: item.tempo ?? null,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    };
    await mutate("sessionExercises", sessionExercise, database);
  }

  return sessionId;
}

/**
 * Starts a routine by id: its live exercises and linked warm-up, loaded here
 * so every Start button (Workout home, the routine's own page — issue #326)
 * starts it the same way.
 */
export async function startSessionFromRoutineId(
  userId: string,
  routineId: string,
  intensity: SessionIntensity | null = null,
  database: JimDatabase = db,
  gymId: string | null = null,
): Promise<string> {
  const routine = await database.routines.get(routineId);
  const items = await database.routineExercises.where("routineId").equals(routineId).toArray();
  return startSessionFromRoutine(
    userId,
    {
      id: routineId,
      name: routine?.name ?? "Workout",
      warmupRoutineId: routine?.warmupRoutineId,
    },
    items.filter((item) => !item.deletedAt),
    database,
    intensity,
    gymId,
  );
}
