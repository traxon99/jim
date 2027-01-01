import type { SessionIntensity } from "../dpr/decide";
import { parsePlateauConfig, plateauWorkoutLift } from "../dpr/plateau";
import { dayKey } from "../injuries/days";
import { uuidv7 } from "../uuid";
import { isWarmupExercise } from "../warmups/category";
import { planSessionExercises } from "../warmups/session-plan";
import type { RoutineExerciseRow, SessionExerciseRow, SessionRow } from "./rows";
import type { WorkoutStore } from "./store";

export async function startEmptySession(store: WorkoutStore, userId: string): Promise<string> {
  const deviceId = await store.deviceId();
  const now = new Date();
  const session: SessionRow = {
    id: uuidv7(),
    userId,
    routineId: null,
    name: null,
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
  await store.put("sessions", session);
  return session.id;
}

/**
 * Clones a routine's exercises onto a fresh session (targets stay on the
 * routine; see routine-detail.tsx for the source data). A linked warm-up
 * routine's exercises are prepended and any warm-up exercises grouped at
 * the start (issue #59, see planSessionExercises).
 */
export async function startSessionFromRoutine(
  store: WorkoutStore,
  userId: string,
  routine: { id: string; name: string; warmupRoutineId?: string | null },
  routineExercises: readonly RoutineExerciseRow[],
  /** The pre-workout sheet's "how hard today?" pick (issue #235); DPR users only. */
  intensity: SessionIntensity | null = null,
  /** The pre-workout sheet's gym pick (issue #454); null for none. */
  gymId: string | null = null,
): Promise<string> {
  const deviceId = await store.deviceId();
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
  await store.put("sessions", session);

  const warmupRoutine = routine.warmupRoutineId
    ? await store.get("routines", routine.warmupRoutineId)
    : undefined;
  const warmupItems =
    warmupRoutine && !warmupRoutine.deletedAt
      ? (await store.where("routineExercises", "routineId", [warmupRoutine.id])).filter(
          (item) => !item.deletedAt,
        )
      : [];

  // A running plateau rung (issue #914) swaps in its variant or sets its tempo.
  const settings = await store.settings();
  const plateau = settings.dprEnabled ? parsePlateauConfig(settings.dprPlateau) : null;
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
  const exercises = await Promise.all(exerciseIds.map((id) => store.get("exercises", id)));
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
    await store.put("sessionExercises", sessionExercise);
  }

  return sessionId;
}

/**
 * Starts a routine by id: its live exercises and linked warm-up, loaded here
 * so every Start button (Workout home, the routine's own page — issue #326)
 * starts it the same way.
 */
export async function startSessionFromRoutineId(
  store: WorkoutStore,
  userId: string,
  routineId: string,
  intensity: SessionIntensity | null = null,
  gymId: string | null = null,
): Promise<string> {
  const routine = await store.get("routines", routineId);
  const items = await store.where("routineExercises", "routineId", [routineId]);
  return startSessionFromRoutine(
    store,
    userId,
    {
      id: routineId,
      name: routine?.name ?? "Workout",
      warmupRoutineId: routine?.warmupRoutineId,
    },
    items.filter((item) => !item.deletedAt),
    intensity,
    gymId,
  );
}
