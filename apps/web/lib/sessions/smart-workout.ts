import { type JimDatabase, db } from "@/lib/db/schema";
import { startSmartSession as start, suggestExercisesFromStore } from "@jim/core";
import { workoutStore } from "./store";

export { SMART_WORKOUT_NAME } from "@jim/core";

/** See `suggestExercisesFromStore` in `@jim/core`. */
export function suggestExercisesFromDb(
  userId: string,
  workoutExerciseIds: readonly string[],
  database: JimDatabase = db,
  now: Date = new Date(),
): Promise<string[]> {
  return suggestExercisesFromStore(workoutStore(database), userId, workoutExerciseIds, now);
}

/** Starts an ad hoc session pre-filled with the smart workout's exercises. */
export function startSmartSession(
  userId: string,
  database: JimDatabase = db,
  now: Date = new Date(),
): Promise<string> {
  return start(workoutStore(database), userId, now);
}
