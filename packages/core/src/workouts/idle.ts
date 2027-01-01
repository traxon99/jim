import { lastWorkoutActivity, shouldAutoEnd } from "../sessions/workout-idle";
import { finalizeSession } from "./finish";
import type { SessionRow } from "./rows";
import type { WorkoutStore } from "./store";

export interface ActiveWorkoutActivity {
  session: SessionRow;
  lastActivityAt: Date;
}

/**
 * The workouts in progress that this device owns (it started or last
 * changed them), each with its last activity (issue #648). Another device's
 * workout is left alone: its sets may not have synced here yet, so this
 * device can't tell whether it's really idle. Reads only, so it can run
 * inside a live query; the caller supplies the device id.
 */
export async function ownActiveWorkouts(
  store: WorkoutStore,
  deviceId: string,
  now: Date = new Date(),
): Promise<ActiveWorkoutActivity[]> {
  const active = (await store.all("sessions")).filter(
    (session) => !session.endedAt && !session.deletedAt && session.deviceId === deviceId,
  );
  const result: ActiveWorkoutActivity[] = [];
  for (const session of active) {
    const sessionExercises = await store.where("sessionExercises", "sessionId", [session.id]);
    const sets =
      sessionExercises.length > 0
        ? await store.where(
            "sets",
            "sessionExerciseId",
            sessionExercises.map((se) => se.id),
          )
        : [];
    const times = [
      session.updatedAt,
      ...sessionExercises.map((se) => se.updatedAt),
      ...sets.map((set) => set.completedAt),
    ];
    result.push({
      session,
      lastActivityAt: lastWorkoutActivity(times, session.startedAt, now),
    });
  }
  return result;
}

/**
 * Ends every workout this device owns that has sat idle past the user's
 * auto-end setting, dated to its last activity. Returns how many it ended.
 */
export async function autoEndIdleWorkouts(
  store: WorkoutStore,
  deviceId: string,
  autoEndMinutes: number | null,
  now: Date = new Date(),
): Promise<number> {
  if (autoEndMinutes === null) return 0;
  let ended = 0;
  for (const { session, lastActivityAt } of await ownActiveWorkouts(store, deviceId, now)) {
    if (!shouldAutoEnd(lastActivityAt, autoEndMinutes, now)) continue;
    await finalizeSession(store, session, lastActivityAt);
    ended++;
  }
  return ended;
}
