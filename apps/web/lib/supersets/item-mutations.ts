import { type JimDatabase, db } from "@/lib/db/schema";
import { workoutStore } from "@/lib/sessions/store";
import * as core from "@jim/core";

export type { ExerciseItemTable } from "@jim/core";

/*
 * The exercise-list edits of `@jim/core` on this browser's database: the
 * workout and the routine editor both edit theirs this way (issue #550).
 */
type Table = core.ExerciseItemTable;
type Row<T extends Table> = core.WorkoutTables[T];

export function applySupersetChanges<T extends Table>(
  table: T,
  items: readonly Row<T>[],
  changes: readonly core.SupersetChange[],
  database: JimDatabase = db,
): Promise<void> {
  return core.applySupersetChanges(workoutStore(database), table, items, changes);
}

export function formSupersetIn<T extends Table>(
  table: T,
  items: readonly Row<T>[],
  selectedIds: readonly string[],
  editingIds: readonly string[],
  database: JimDatabase = db,
): Promise<void> {
  return core.formSupersetIn(workoutStore(database), table, items, selectedIds, editingIds);
}

export function reorderItemsIn<T extends Table>(
  table: T,
  items: readonly Row<T>[],
  orderedIds: readonly string[],
  database: JimDatabase = db,
): Promise<void> {
  return core.reorderItemsIn(workoutStore(database), table, items, orderedIds);
}

export function addExerciseItems<T extends Table>(
  table: T,
  items: readonly Row<T>[],
  count: number,
  exerciseIds: readonly string[],
  build: Parameters<typeof core.addExerciseItems<T>>[5],
  database: JimDatabase = db,
): Promise<void> {
  return core.addExerciseItems(workoutStore(database), table, items, count, exerciseIds, build);
}
