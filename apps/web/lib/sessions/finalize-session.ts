import { type JimDatabase, type SessionRow, db } from "@/lib/db/schema";
import { runSyncCycle } from "@/lib/sync/engine";
import * as core from "@jim/core";
import { workoutStore } from "./store";

/** Ends the session (see `finalizeSession` in `@jim/core`) and pushes it straight away (ADR-002). */
export async function finalizeSession(
  session: SessionRow,
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
  endedAt?: Date,
): Promise<{ cancelled: boolean }> {
  const result = await core.finalizeSession(workoutStore(database), session, endedAt);
  await runSyncCycle(database, fetchImpl);
  return result;
}

/** Discards a workout in progress, and pushes that straight away too. */
export async function cancelSession(
  session: SessionRow,
  database: JimDatabase = db,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await core.cancelSession(workoutStore(database), session);
  await runSyncCycle(database, fetchImpl);
}

/** Deletes a finished workout; the next foreground sync takes it from there. */
export function deleteSession(session: SessionRow, database: JimDatabase = db): Promise<void> {
  return core.deleteSession(workoutStore(database), session);
}
