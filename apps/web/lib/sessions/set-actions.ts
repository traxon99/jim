import { type JimDatabase, type SetRow, db } from "@/lib/db/schema";
import * as core from "@jim/core";
import { SetValueError } from "@jim/core";
import { workoutStore } from "./store";

export {
  type CompleteSetInput,
  type CompleteSetResult,
  type EditSetInput,
  SetValueError,
} from "@jim/core";

/*
 * The set actions of `@jim/core` on this browser's database. The rules (PRs,
 * rest taken, append-only edits) live there, shared with the native app.
 */

/** Shows a `SetValueError` to the user; anything else is a real bug and keeps propagating. */
export function alertSetValueError(error: unknown): void {
  if (!(error instanceof SetValueError)) throw error;
  window.alert(error.message);
}

export function completeSet(input: core.CompleteSetInput, database: JimDatabase = db) {
  return core.completeSet(workoutStore(database), input);
}

export function editSet(input: core.EditSetInput, database: JimDatabase = db) {
  return core.editSet(workoutStore(database), input);
}

export function updateSetKind(original: SetRow, kind: SetRow["kind"], database: JimDatabase = db) {
  return core.updateSetKind(workoutStore(database), original, kind);
}

export function updateSetCalibration(
  original: SetRow,
  calibration: boolean,
  database: JimDatabase = db,
) {
  return core.updateSetCalibration(workoutStore(database), original, calibration);
}

export function deleteSet(original: SetRow, database: JimDatabase = db) {
  return core.deleteSet(workoutStore(database), original);
}

export function restoreSet(tombstone: SetRow, database: JimDatabase = db) {
  return core.restoreSet(workoutStore(database), tombstone);
}
