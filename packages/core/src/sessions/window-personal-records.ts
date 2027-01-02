import { deletedSessionExerciseIds } from "../history/deleted-sessions";
import { estimateOneRepMax } from "../one-rep-max";
import { resolveCurrentRows } from "../sync/supersede";
import { type ExerciseCategory, isCardioExercise, isWarmupExercise } from "../warmups/category";
import {
  type DetectOptions,
  type PrKind,
  type WeightRepsSet,
  isVisiblePr,
  repsAtWeightExerciseIds,
  tracksRepsAtWeight,
} from "./personal-records";

/**
 * 30, 60 and 90 day PRs (issue #1038): small wins between all-time PRs. A
 * set that isn't an all-time PR but beats every earlier set of its lift in
 * the last 90, 60 or 30 days is a PR for that window. Only the longest window
 * counts, so this list runs longest first.
 */
export const PR_WINDOW_DAYS = [90, 60, 30] as const;

export type PrWindowDays = (typeof PR_WINDOW_DAYS)[number];

export interface DatedWeightRepsSet extends WeightRepsSet {
  completedAt: Date;
}

export interface WindowPr {
  days: PrWindowDays;
  /** The same value visible PRs use: e1RM for a loaded set, reps for a bodyweight one. */
  kind: "1rm" | "reps_at_weight";
  value: number;
  /** The all-time best this set still trails, and when it was set. */
  allTimeBest: number;
  allTimeBestAt: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

type Series = WindowPr["kind"];

/** Which series a set belongs to and its value there, or null when it earns no PR. */
function seriesValue(
  set: WeightRepsSet,
  options: DetectOptions,
): { kind: Series; value: number } | null {
  if (set.reps == null || set.reps <= 0) return null;
  if (set.weight != null && set.weight > 0) {
    return { kind: "1rm", value: estimateOneRepMax(set.weight, set.reps) };
  }
  return options.repsAtWeight ? { kind: "reps_at_weight", value: set.reps } : null;
}

/**
 * The window PR a set earns against the lift's earlier sets, or null: when
 * it is an all-time PR (the `personal_records` row covers that), when it
 * trails a set inside every window, or when the lift has no set older than
 * the window (a new lift's every set would otherwise earn one). `history`
 * may hold any sets of the lift; only those completed before `set` count.
 */
export function detectWindowPr(
  set: DatedWeightRepsSet,
  history: readonly DatedWeightRepsSet[],
  options: DetectOptions,
): WindowPr | null {
  const own = seriesValue(set, options);
  if (!own) return null;
  const at = set.completedAt.getTime();

  const earlier: { value: number; at: number }[] = [];
  for (const other of history) {
    const time = other.completedAt.getTime();
    if (time >= at) continue;
    const value = seriesValue(other, options);
    if (value && value.kind === own.kind) earlier.push({ value: value.value, at: time });
  }
  let best: { value: number; at: number } | null = null;
  for (const entry of earlier) if (!best || entry.value > best.value) best = entry;
  // No history, or an all-time PR: the personal_records row covers that.
  if (!best || own.value > best.value) return null;

  for (const days of PR_WINDOW_DAYS) {
    const start = at - days * DAY_MS;
    let older = false;
    let windowBest = 0;
    for (const entry of earlier) {
      if (entry.at < start) older = true;
      else windowBest = Math.max(windowBest, entry.value);
    }
    if (older && own.value > windowBest) {
      return {
        days,
        kind: own.kind,
        value: own.value,
        allTimeBest: best.value,
        allTimeBestAt: new Date(best.at),
      };
    }
  }
  return null;
}

/**
 * Every window PR in one lift's history, by set id. `sets` is that lift's
 * current, non-deleted working sets (warm-ups and deleted workouts already
 * left out, as PR detection does).
 */
export function windowPersonalRecords(
  sets: readonly (DatedWeightRepsSet & { id: string })[],
  options: DetectOptions,
): Map<string, WindowPr> {
  const result = new Map<string, WindowPr>();
  for (const set of sets) {
    const pr = detectWindowPr(set, sets, options);
    if (pr) result.set(set.id, pr);
  }
  return result;
}

export interface SetWindowPr extends WindowPr {
  exerciseId: string;
  setId: string;
  achievedAt: Date;
}

/**
 * Every window PR in the given rows, by set id. Like cardio records, they're
 * computed from set history where they're shown rather than stored: current,
 * non-deleted working sets in workouts that still exist, on exercises that
 * earn PRs (not warm-up or cardio), the same history PR detection reads.
 * Shared by the app and the MCP server so the two can't drift.
 */
export function windowPrsFromRows(rows: {
  sessions: readonly { id: string; deletedAt: Date | null }[];
  sessionExercises: readonly {
    id: string;
    sessionId: string;
    exerciseId: string;
    deletedAt: Date | null;
  }[];
  sets: readonly SupersedableSet[];
  exercises: readonly {
    id: string;
    category?: ExerciseCategory | null;
    trackingType?: string | null;
  }[];
  /**
   * The lifts' stored PR rows: a set with a visible all-time PR
   * (`isVisiblePr`) is that PR, never also a window PR.
   */
  personalRecords?: readonly {
    setId: string | null;
    kind: PrKind;
    exerciseId: string;
    deletedAt: Date | null;
  }[];
}): Map<string, SetWindowPr> {
  const exerciseById = new Map(rows.exercises.map((exercise) => [exercise.id, exercise]));
  const deleted = deletedSessionExerciseIds(rows.sessions, rows.sessionExercises);
  const exerciseBySessionExercise = new Map<string, string>();
  for (const sessionExercise of rows.sessionExercises) {
    if (deleted.has(sessionExercise.id)) continue;
    const exercise = exerciseById.get(sessionExercise.exerciseId);
    if (exercise && (isWarmupExercise(exercise) || isCardioExercise(exercise))) continue;
    exerciseBySessionExercise.set(sessionExercise.id, sessionExercise.exerciseId);
  }

  const byExercise = new Map<string, (DatedWeightRepsSet & { id: string })[]>();
  for (const set of resolveCurrentRows(rows.sets)) {
    if (set.deletedAt || set.kind === "warmup" || !set.completedAt) continue;
    const exerciseId = exerciseBySessionExercise.get(set.sessionExerciseId);
    if (!exerciseId) continue;
    const entry = {
      id: set.id,
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      completedAt: set.completedAt,
    };
    const list = byExercise.get(exerciseId);
    if (list) list.push(entry);
    else byExercise.set(exerciseId, [entry]);
  }

  const repsExerciseIds = repsAtWeightExerciseIds(rows.exercises);
  const visiblePrSetIds = new Set(
    (rows.personalRecords ?? []).flatMap((pr) =>
      !pr.deletedAt && pr.setId && isVisiblePr(pr, repsExerciseIds) ? [pr.setId] : [],
    ),
  );

  const result = new Map<string, SetWindowPr>();
  for (const [exerciseId, sets] of byExercise) {
    const repsAtWeight = tracksRepsAtWeight(exerciseById.get(exerciseId)?.trackingType);
    const completedAt = new Map(sets.map((set) => [set.id, set.completedAt]));
    for (const [setId, pr] of windowPersonalRecords(sets, { repsAtWeight })) {
      if (visiblePrSetIds.has(setId)) continue;
      result.set(setId, {
        ...pr,
        exerciseId,
        setId,
        achievedAt: completedAt.get(setId) ?? new Date(0),
      });
    }
  }
  return result;
}

interface SupersedableSet {
  id: string;
  supersedesId: string | null;
  sessionExerciseId: string;
  kind: string;
  weight: string | number | null;
  reps: number | null;
  completedAt: Date;
  deletedAt: Date | null;
}
