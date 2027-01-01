import { type JimDatabase, db } from "@/lib/db/schema";
import * as core from "@jim/core";
import { workoutStore } from "./store";

/** See `loadEarlierStickyNotes` in `@jim/core`. */
export function loadEarlierStickyNotes(
  exerciseId: string,
  currentSessionId: string,
  database: JimDatabase = db,
): Promise<core.StickyNoteSource[]> {
  return core.loadEarlierStickyNotes(workoutStore(database), exerciseId, currentSessionId);
}
