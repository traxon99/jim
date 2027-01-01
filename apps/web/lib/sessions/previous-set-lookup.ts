import { type JimDatabase, db } from "@/lib/db/schema";
import * as core from "@jim/core";
import { workoutStore } from "./store";

export { NO_PREVIOUS_SETS } from "@jim/core";

/** See `loadPreviousSets` in `@jim/core`. */
export function loadPreviousSets(
  exerciseId: string,
  currentSessionId: string,
  database: JimDatabase = db,
): Promise<core.PreviousSetsByKind> {
  return core.loadPreviousSets(workoutStore(database), exerciseId, currentSessionId);
}
