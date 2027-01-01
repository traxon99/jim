import { applyItemOrder } from "../routines/reorder";
import {
  type SupersetChange,
  formSuperset,
  nextSupersetGroup,
  normalizeSupersets,
} from "../supersets/supersets";
import type { WorkoutStore, WorkoutTables } from "./store";
/**
 * The exercise lists the workout and the routine editor both edit the same
 * way (issue #550): one copy of adding, superset grouping and reordering,
 * parameterized by table.
 */
export type ExerciseItemTable = "sessionExercises" | "routineExercises";
type ItemRow<T extends ExerciseItemTable> = WorkoutTables[T];

/** Writes each change's new `supersetGroup`; ids not in `items` are skipped. */
export async function applySupersetChanges<T extends ExerciseItemTable>(
  store: WorkoutStore,
  table: T,
  items: readonly ItemRow<T>[],
  changes: readonly SupersetChange[],
): Promise<void> {
  if (changes.length === 0) return;
  const deviceId = await store.deviceId();
  const now = new Date();
  for (const change of changes) {
    const original = items.find((item) => item.id === change.id);
    if (!original) continue;
    await store.put(table, {
      ...original,
      supersetGroup: change.supersetGroup,
      updatedAt: now,
      deviceId,
    });
  }
}

/**
 * The superset card's picks become one superset, moved together (issue
 * #360). The items reuse their own positions, so anything outside `items`
 * (a workout's warm-ups) stays put.
 */
export async function formSupersetIn<T extends ExerciseItemTable>(
  store: WorkoutStore,
  table: T,
  items: readonly ItemRow<T>[],
  selectedIds: readonly string[],
  editingIds: readonly string[],
): Promise<void> {
  const positions = items.map((item) => item.position);
  const formed = formSuperset(items, selectedIds, editingIds);
  const deviceId = await store.deviceId();
  const now = new Date();
  for (const [index, item] of formed.entries()) {
    const original = items.find((other) => other.id === item.id);
    const position = positions[index] ?? item.position;
    if (!original) continue;
    if (original.position === position && original.supersetGroup === item.supersetGroup) continue;
    await store.put(table, {
      ...original,
      position,
      supersetGroup: item.supersetGroup,
      updatedAt: now,
      deviceId,
    });
  }
}

/**
 * Saves `items` in the order `orderedIds` lists them (issue #658). The items
 * reuse their own positions, so anything outside `items` (a workout's
 * warm-ups) stays put, and a move that splits or strands a superset cleans
 * it up (issue #228). Only rows whose position or group changed are written.
 */
export async function reorderItemsIn<T extends ExerciseItemTable>(
  store: WorkoutStore,
  table: T,
  items: readonly ItemRow<T>[],
  orderedIds: readonly string[],
): Promise<void> {
  const reordered = applyItemOrder(items, orderedIds);
  const groups = new Map(
    normalizeSupersets(reordered).map((change) => [change.id, change.supersetGroup]),
  );
  const deviceId = await store.deviceId();
  const now = new Date();
  for (const item of reordered) {
    const original = items.find((other) => other.id === item.id);
    if (!original) continue;
    const supersetGroup = groups.has(item.id)
      ? (groups.get(item.id) ?? null)
      : original.supersetGroup;
    if (original.position === item.position && original.supersetGroup === supersetGroup) continue;
    await store.put(table, {
      ...original,
      position: item.position,
      supersetGroup,
      updatedAt: now,
      deviceId,
    });
  }
}

/**
 * Appends the picked exercises after `count` existing ones. Picking several
 * at once adds them as one superset (issue #269). `build` fills in the
 * table's own columns.
 */
export async function addExerciseItems<T extends ExerciseItemTable>(
  store: WorkoutStore,
  table: T,
  items: readonly ItemRow<T>[],
  count: number,
  exerciseIds: readonly string[],
  build: (fields: {
    exerciseId: string;
    position: number;
    supersetGroup: number | null;
    now: Date;
    deviceId: string;
  }) => ItemRow<T>,
): Promise<void> {
  const deviceId = await store.deviceId();
  const now = new Date();
  const supersetGroup = exerciseIds.length > 1 ? nextSupersetGroup(items) : null;
  for (const [offset, exerciseId] of exerciseIds.entries()) {
    await store.put(
      table,
      build({ exerciseId, position: count + offset, supersetGroup, now, deviceId }),
    );
  }
}
