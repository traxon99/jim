import { resolveCurrentRows } from "../sync/supersede";
import type { SessionRow } from "./rows";
import type { WorkoutStore } from "./store";

/** True once at least one non-deleted set has been logged anywhere in the session. */
async function hasLoggedSets(store: WorkoutStore, sessionId: string): Promise<boolean> {
  const sessionExercises = await store.where("sessionExercises", "sessionId", [sessionId]);
  const sessionExerciseIds = sessionExercises.map((se) => se.id);
  if (sessionExerciseIds.length === 0) return false;

  const allSets = await store.where("sets", "sessionExerciseId", sessionExerciseIds);
  return resolveCurrentRows(allSets).some((set) => !set.deletedAt);
}

/**
 * Ends the session. The caller syncs right after — session finalize is its
 * own sync trigger (ADR-002, docs/ARCHITECTURE.md §3), not something that
 * waits for the next foreground trigger. A session with no exercises added, or none
 * with any set logged, is cancelled (soft-deleted) instead of being tracked.
 *
 * `endedAt` defaults to now; auto-end (issue #648) passes the workout's last
 * activity instead, so an idle hour doesn't count as training time.
 */
export async function finalizeSession(
  store: WorkoutStore,
  session: SessionRow,
  endedAt?: Date,
): Promise<{ cancelled: boolean }> {
  const deviceId = await store.deviceId();
  const now = new Date();
  const cancelled = !(await hasLoggedSets(store, session.id));

  await store.put(
    "sessions",
    cancelled
      ? { ...session, deletedAt: now, updatedAt: now, deviceId }
      : { ...session, endedAt: endedAt ?? now, updatedAt: now, deviceId },
  );
  return { cancelled };
}

/**
 * Discards an in-progress session outright, regardless of whether any sets
 * were logged — the explicit "Cancel workout" action, distinct from the
 * implicit cancel `finalizeSession` performs for an empty session on
 * Finish. Same soft-delete as finalize, and the caller syncs right after too (ADR-002).
 */
export async function cancelSession(store: WorkoutStore, session: SessionRow): Promise<void> {
  const deviceId = await store.deviceId();
  const now = new Date();
  await store.put("sessions", { ...session, deletedAt: now, updatedAt: now, deviceId });
}

/**
 * Deletes an already-finished session from history — the same tombstone as
 * `cancelSession`, but for a session the user is done with rather than one
 * still in progress, so it relies on the normal foreground sync triggers
 * (ADR-002) instead of forcing an immediate one.
 */
export async function deleteSession(store: WorkoutStore, session: SessionRow): Promise<void> {
  const deviceId = await store.deviceId();
  const now = new Date();
  await store.put("sessions", { ...session, deletedAt: now, updatedAt: now, deviceId });
}
