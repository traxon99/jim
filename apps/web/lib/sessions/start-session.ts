import { type JimDatabase, type RoutineExerciseRow, db } from "@/lib/db/schema";
import * as core from "@jim/core";
import { workoutStore } from "./store";

export function startEmptySession(userId: string, database: JimDatabase = db): Promise<string> {
  return core.startEmptySession(workoutStore(database), userId);
}

/** See `startSessionFromRoutine` in `@jim/core`. */
export function startSessionFromRoutine(
  userId: string,
  routine: { id: string; name: string; warmupRoutineId?: string | null },
  routineExercises: readonly RoutineExerciseRow[],
  database: JimDatabase = db,
  intensity: core.SessionIntensity | null = null,
  gymId: string | null = null,
): Promise<string> {
  return core.startSessionFromRoutine(
    workoutStore(database),
    userId,
    routine,
    routineExercises,
    intensity,
    gymId,
  );
}

/** See `startSessionFromRoutineId` in `@jim/core`. */
export function startSessionFromRoutineId(
  userId: string,
  routineId: string,
  intensity: core.SessionIntensity | null = null,
  database: JimDatabase = db,
  gymId: string | null = null,
): Promise<string> {
  return core.startSessionFromRoutineId(
    workoutStore(database),
    userId,
    routineId,
    intensity,
    gymId,
  );
}
