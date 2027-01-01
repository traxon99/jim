import type { JimDatabase } from "@/lib/db/schema";
import { type DprSnapshot, type RepRange, buildDprSnapshot } from "@jim/core";

export { buildDprSnapshot, defaultRepRange, e1rmSeries } from "@jim/core";
export type { DprSnapshot, DprSourceRows } from "@jim/core";

/** Reads everything DPR derives from out of Dexie in one pass. */
export async function loadDprSnapshot(
  database: JimDatabase,
  defaultRange: RepRange,
): Promise<DprSnapshot> {
  const [sessions, sessionExercises, sets, routines, routineExercises, sickDays] =
    await Promise.all([
      database.sessions.toArray(),
      database.sessionExercises.toArray(),
      database.sets.toArray(),
      database.routines.toArray(),
      database.routineExercises.toArray(),
      database.sickDays.toArray(),
    ]);
  return buildDprSnapshot(
    { sessions, sessionExercises, sets, routines, routineExercises, sickDays },
    defaultRange,
  );
}
