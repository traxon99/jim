import type { ExerciseRow, RoutineExerciseRow } from "@/lib/db/schema";
import {
  type DprCallInfo,
  type DprContext,
  dprCallFor,
  dprWorkoutVolumeSets,
} from "@/lib/dpr/calls";
import type { SessionIntensity } from "@jim/core";

export interface PreWorkoutRow {
  id: string;
  exerciseId: string;
  name: string;
  /** "3 × 6–8", "3 sets", "8 reps" — null with no targets. */
  plan: string | null;
  /** DPR's call for a focused lift at the picked intensity, else null. */
  dpr: DprCallInfo | null;
}

/** "3 × 6–8" from a routine item's targets; null when it has none. */
export function formatPlan(
  item: Pick<RoutineExerciseRow, "targetSets" | "targetRepsLow" | "targetRepsHigh">,
): string | null {
  const { targetSets: sets, targetRepsLow: low, targetRepsHigh: high } = item;
  const reps =
    low != null && high != null && low !== high ? `${low}–${high}` : (low ?? high ?? null);
  if (sets != null && reps != null) return `${sets} × ${reps}`;
  if (sets != null) return `${sets} set${sets === 1 ? "" : "s"}`;
  if (reps != null) return `${reps} reps`;
  return null;
}

/**
 * The pre-workout sheet's exercise list (issue #235): a routine's live items
 * in order, each with its plan and, for DPR's focused lifts, the call for
 * the intensity picked so far. Without DPR (`ctx` null, issue #282) every
 * row's call is null and names come from `exercises`.
 */
export function buildPreWorkoutRows(
  ctx: DprContext | null,
  items: readonly RoutineExerciseRow[],
  intensity: SessionIntensity,
  exercises: ReadonlyMap<string, Pick<ExerciseRow, "name">> = ctx?.exercises ?? new Map(),
): PreWorkoutRow[] {
  const live = items.filter((item) => !item.deletedAt).sort((a, b) => a.position - b.position);
  // Mesocycle mode (issue #250) plans this week's sets, within the
  // workout's budget on added sets (issue #964).
  const volumeSets = dprWorkoutVolumeSets(
    ctx,
    live.map((item) => ({ exerciseId: item.exerciseId, target: item })),
  );
  return live.map((item, index) => ({
    id: item.id,
    exerciseId: item.exerciseId,
    name: exercises.get(item.exerciseId)?.name ?? "Exercise",
    plan: formatPlan({ ...item, targetSets: volumeSets[index] ?? item.targetSets }),
    dpr: ctx ? dprCallFor(ctx, item.exerciseId, item, intensity) : null,
  }));
}

/** Longest list the pre-workout sheet shows whole (#856). */
export const PRE_WORKOUT_FULL_LIST = 6;
/** Rows shown above "N more" once a list is longer than that. */
export const PRE_WORKOUT_COLLAPSED_ROWS = 5;

/**
 * The rows the pre-workout sheet shows (#856): every row up to 6, else the
 * first 5 and a count for the "N more" row, until the lifter expands it.
 */
export function visiblePreWorkoutRows<T>(
  rows: readonly T[],
  expanded: boolean,
): { shown: readonly T[]; hidden: number } {
  if (expanded || rows.length <= PRE_WORKOUT_FULL_LIST) return { shown: rows, hidden: 0 };
  return {
    shown: rows.slice(0, PRE_WORKOUT_COLLAPSED_ROWS),
    hidden: rows.length - PRE_WORKOUT_COLLAPSED_ROWS,
  };
}
