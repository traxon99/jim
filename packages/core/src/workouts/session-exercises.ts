import type { DprCallInfo } from "../dpr/context";
import type { DprPresetName } from "../dpr/presets";
import { dprSuggestionFrom } from "../dpr/suggestion";
import { normalizeSupersets } from "../supersets/supersets";
import { uuidv7 } from "../uuid";
import { addExerciseItems, applySupersetChanges } from "./items";
import type { SessionExerciseRow } from "./rows";
import type { WorkoutStore } from "./store";

/*
 * Edits to one exercise of a workout in progress. Each reads the row fresh,
 * so two quick taps both count.
 */

type Patch = Partial<Omit<SessionExerciseRow, "id" | "userId" | "sessionId">>;

export async function patchSessionExercise(
  store: WorkoutStore,
  id: string,
  patch: Patch | ((row: SessionExerciseRow) => Patch),
): Promise<void> {
  const row = await store.get("sessionExercises", id);
  if (!row) return;
  await store.put("sessionExercises", {
    ...row,
    ...(typeof patch === "function" ? patch(row) : patch),
    updatedAt: new Date(),
    deviceId: await store.deviceId(),
  });
}

/** Appends the picked exercises; several at once go in as one superset (issue #269). */
export function addSessionExercises(
  store: WorkoutStore,
  input: {
    userId: string;
    sessionId: string;
    /** The workout's main exercises, without the warm-up block. */
    mainItems: readonly SessionExerciseRow[];
    /** How many exercises the workout has, warm-ups included. */
    count: number;
    exerciseIds: readonly string[];
  },
): Promise<void> {
  const { userId, sessionId, mainItems, count, exerciseIds } = input;
  return addExerciseItems(
    store,
    "sessionExercises",
    mainItems,
    count,
    exerciseIds,
    ({ exerciseId, position, supersetGroup, now, deviceId }) => ({
      id: uuidv7(),
      userId,
      sessionId,
      exerciseId,
      position,
      supersetGroup,
      notes: null,
      stickyNote: null,
      restSeconds: null,
      warmupSets: null,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    }),
  );
}

/**
 * Swaps the lift, keeping its place. Only for an exercise with nothing
 * logged: sets belong to the exercise they were lifted on, and they're
 * append-only (ADR-003). What was set for the old lift goes with it.
 */
export function replaceSessionExercise(
  store: WorkoutStore,
  id: string,
  exerciseId: string,
): Promise<void> {
  return patchSessionExercise(store, id, {
    exerciseId,
    notes: null,
    stickyNote: null,
    restSeconds: null,
    warmupSets: null,
    addedSets: null,
    skippedSetIndices: null,
    tempo: null,
  });
}

/** Removes an exercise with its sets, and dissolves a superset it leaves with one member. */
export async function removeSessionExercise(
  store: WorkoutStore,
  mainItems: readonly SessionExerciseRow[],
  id: string,
): Promise<void> {
  await patchSessionExercise(store, id, { deletedAt: new Date() });
  await applySupersetChanges(
    store,
    "sessionExercises",
    mainItems,
    normalizeSupersets(mainItems.filter((item) => item.id !== id)),
  );
}

/** Takes a planned row off the table (issue #350), here and on every other device. */
export function skipSetRow(store: WorkoutStore, id: string, index: number): Promise<void> {
  return patchSessionExercise(store, id, (row) => ({
    skippedSetIndices: [...new Set([...(row.skippedSetIndices ?? []), index])],
  }));
}

/** Puts a skipped row back. */
export async function unskipSetRow(store: WorkoutStore, id: string, index: number): Promise<void> {
  const row = await store.get("sessionExercises", id);
  if (!row?.skippedSetIndices?.includes(index)) return;
  await patchSessionExercise(store, id, (current) => ({
    skippedSetIndices: (current.skippedSetIndices ?? []).filter((other) => other !== index),
  }));
}

/**
 * "+ Add Set" brings back the first working row taken off, if any, else
 * plans one more working set past the program's. A skipped warm-up (a
 * deleted one, issue #438) isn't what it adds.
 */
export function addSetRow(
  store: WorkoutStore,
  id: string,
  kindAt: (index: number) => string,
): Promise<void> {
  return patchSessionExercise(store, id, (row) => {
    const skipped = row.skippedSetIndices ?? [];
    const working = skipped.filter((index) => kindAt(index) !== "warmup");
    if (working.length === 0) return { addedSets: (row.addedSets ?? 0) + 1 };
    const first = Math.min(...working);
    return { skippedSetIndices: skipped.filter((index) => index !== first) };
  });
}

/**
 * Logs what PRP suggested when the rows were prefilled (issue #906), once.
 * Never replaced: it's measured against what was lifted, and the call itself
 * stays derived from set history. Call it only before anything is logged.
 */
export async function recordDprSuggestion(
  store: WorkoutStore,
  id: string,
  call: DprCallInfo,
  preset: DprPresetName,
): Promise<void> {
  const suggestion = dprSuggestionFrom(call, preset);
  if (suggestion.weight === null) return;
  const row = await store.get("sessionExercises", id);
  if (!row || row.dprSuggestion != null) return;
  await patchSessionExercise(store, id, { dprSuggestion: suggestion });
}
