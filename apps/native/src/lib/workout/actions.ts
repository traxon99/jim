import {
  type SessionExerciseRow,
  type SessionIntensity,
  type SessionRow,
  addSessionExercises,
  cancelSession,
  finalizeSession,
  isWarmupExercise,
  partitionWarmups,
  replaceSessionExercise,
  sortGyms,
  startEmptySession,
  startSessionFromRoutineId,
  startSmartSession,
} from "@jim/core";
import { openStore } from "../db";
import type { GymRow } from "../rows";
import { syncNow } from "../sync";
import { restTimer } from "./rest";
import { openWorkoutStore } from "./store";

export type StartRequest =
  | { kind: "empty" | "smart" }
  | { kind: "routine"; routineId: string; intensity: SessionIntensity | null };

/** Starts a workout from this phone's own data, signal or not. */
export async function startWorkout(userId: string, request: StartRequest): Promise<void> {
  const store = await openWorkoutStore();
  if (request.kind === "routine") {
    const home = sortGyms(await (await openStore()).all<GymRow>("gyms"))[0];
    await startSessionFromRoutineId(
      store,
      userId,
      request.routineId,
      request.intensity,
      home?.id ?? null,
    );
  } else if (request.kind === "smart") await startSmartSession(store, userId);
  else await startEmptySession(store, userId);
  void syncNow();
}

/** Ends the workout and pushes it. False when nothing was logged, so it was cancelled instead. */
export async function finishWorkout(session: SessionRow): Promise<boolean> {
  const { cancelled } = await finalizeSession(await openWorkoutStore(), session);
  restTimer.skip();
  void syncNow();
  return !cancelled;
}

export async function discardWorkout(session: SessionRow): Promise<void> {
  await cancelSession(await openWorkoutStore(), session);
  restTimer.skip();
  void syncNow();
}

/** Adds an exercise to the end of the workout, or puts it in `replacing`'s place. */
export async function pickExercise(input: {
  userId: string;
  sessionId: string;
  exerciseId: string;
  replacing?: string;
}): Promise<void> {
  const store = await openWorkoutStore();
  if (input.replacing) return replaceSessionExercise(store, input.replacing, input.exerciseId);
  const items = (await store.where("sessionExercises", "sessionId", [input.sessionId]))
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.position - b.position);
  const exercises = await Promise.all(items.map((item) => store.get("exercises", item.exerciseId)));
  const warmups = new Set(exercises.flatMap((e) => (e && isWarmupExercise(e) ? [e.id] : [])));
  const { main } = partitionWarmups<SessionExerciseRow>(items, (id) => warmups.has(id));
  await addSessionExercises(store, {
    userId: input.userId,
    sessionId: input.sessionId,
    mainItems: main,
    count: items.length,
    exerciseIds: [input.exerciseId],
  });
}
