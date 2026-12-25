import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, type SessionRow, db } from "@/lib/db/schema";
import { deleteSession } from "@/lib/sessions/finalize-session";
import { getDeviceId } from "@/lib/sync/engine";
import { uuidv7 } from "@jim/core";
import type { GarminActivityItem } from "./client-api";

/**
 * "Add lifts" on a strength activity nobody logged in Jim (issue #966): a
 * finished workout at the activity's own times, to fill in with the workout
 * editor. Garmin's half joins it by time once it syncs. It stays off Strava,
 * where the watch may already have put it.
 */
export async function createWorkoutFromActivity(
  userId: string,
  activity: Pick<GarminActivityItem, "startedAt" | "durationSeconds">,
  database: JimDatabase = db,
): Promise<string> {
  const session: SessionRow = {
    id: uuidv7(),
    userId,
    routineId: null,
    name: "Strength",
    startedAt: activity.startedAt,
    endedAt: new Date(activity.startedAt.getTime() + Math.max(60, activity.durationSeconds) * 1000),
    notes: null,
    bodyweight: null,
    intensity: null,
    gymId: null,
    stravaPost: false,
    deviceId: await getDeviceId(database),
    updatedAt: new Date(),
    deletedAt: null,
    serverSeq: 0,
  };
  await mutate("sessions", session, database);
  return session.id;
}

/** Takes back a workout made by "Add lifts" that was left without any. */
export async function discardIfEmpty(
  sessionId: string,
  database: JimDatabase = db,
): Promise<boolean> {
  const session = await database.sessions.get(sessionId);
  if (!session || session.deletedAt) return true;
  const items = await database.sessionExercises.where("sessionId").equals(sessionId).toArray();
  if (items.some((item) => !item.deletedAt)) return false;
  await deleteSession(session, database);
  return true;
}
