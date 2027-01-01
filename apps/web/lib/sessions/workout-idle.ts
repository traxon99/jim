import { type JimDatabase, db } from "@/lib/db/schema";
import { runSyncCycle } from "@/lib/sync/engine";
import * as core from "@jim/core";
import { workoutStore } from "./store";

export type { ActiveWorkoutActivity } from "@jim/core";

/** See `ownActiveWorkouts` in `@jim/core`. */
export function ownActiveWorkouts(
  deviceId: string,
  database: JimDatabase = db,
  now: Date = new Date(),
): Promise<core.ActiveWorkoutActivity[]> {
  return core.ownActiveWorkouts(workoutStore(database), deviceId, now);
}

/** Ends this device's idle workouts, and pushes any it ended. Returns how many. */
export async function autoEndIdleWorkouts(
  deviceId: string,
  autoEndMinutes: number | null,
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<number> {
  const ended = await core.autoEndIdleWorkouts(
    workoutStore(database),
    deviceId,
    autoEndMinutes,
    now,
  );
  if (ended > 0) await runSyncCycle(database, fetchImpl);
  return ended;
}
