import type { ExerciseRow, PersonalRecordRow, SessionExerciseRow, SetRow } from "@/lib/db/schema";
import {
  type CardioKind,
  type CardioWorkoutSummary,
  type DistanceUnit,
  type PrKind,
  type WindowPr,
  cardioKindOf,
  exerciseDisplayName,
  formatTempo,
  isCardioExercise,
  isVisiblePr,
  isWarmupExercise,
  parseTempo,
  repsAtWeightExerciseIds,
  resolveCurrentRows,
  summarizeCardioWorkout,
} from "@jim/core";

export interface SessionDetailSet {
  id: string;
  setIndex: number;
  kind: SetRow["kind"];
  weight: number | null;
  reps: number | null;
  durationSeconds: number | null;
  distance: number | null;
  rpe: number | null;
  /** Rest taken before the set and its target (issue #233). */
  restSeconds: number | null;
  restTargetSeconds: number | null;
  /** How long the set took, from the working set timer (issue #634). */
  workSeconds?: number | null;
  /** Seconds per full mile or km, when GPS tracked it (issue #1040). */
  splitSeconds?: readonly number[] | null;
  /** PR kinds the set achieved that show outside the PR page (`isVisiblePr`). */
  prKinds: PrKind[];
  /** The 30/60/90 day PR the set earned when it has no visible PR (issue #1038). */
  windowPr?: WindowPr | null;
}

export interface SessionDetailExercise {
  sessionExerciseId: string;
  exerciseId: string;
  exerciseName: string;
  /** A warm-up exercise (jumping jacks, arm circles), not training. */
  isWarmup: boolean;
  /** A cardio exercise: distance and time rather than weight and reps. */
  isCardio: boolean;
  /** Its sport, for its icon, color and units; null when it isn't cardio. */
  cardioKind?: CardioKind | null;
  notes: string | null;
  /** The tempo the workout used (issue #845), canonical "3-1-1", or null. */
  tempo: string | null;
  sets: SessionDetailSet[];
}

/**
 * "Session detail: every exercise, every set, PRs achieved" (STORIES.md S7)
 * — every current (resolved, non-deleted) set for one session, grouped by
 * exercise in routine order, each set tagged with whichever visible PR kinds
 * it achieved (only e1RM, issue #389).
 */
function canonicalTempo(value: string | null | undefined): string | null {
  const tempo = parseTempo(value);
  return tempo ? formatTempo(tempo) : null;
}

export function buildSessionDetailExercises(
  sessionId: string,
  sessionExercises: readonly SessionExerciseRow[],
  exercises: readonly (Pick<ExerciseRow, "id" | "name" | "category"> &
    Partial<Pick<ExerciseRow, "trackingType" | "slug">>)[],
  sets: readonly SetRow[],
  personalRecords: readonly PersonalRecordRow[],
  /** Window PRs by set id (`windowPrsFromRows`); none when left out. */
  windowPrs?: ReadonlyMap<string, WindowPr>,
): SessionDetailExercise[] {
  const exerciseNames = new Map(
    exercises.map((exercise) => [exercise.id, exerciseDisplayName(exercise)]),
  );
  const warmupExerciseIds = new Set(
    exercises.filter((exercise) => isWarmupExercise(exercise)).map((exercise) => exercise.id),
  );

  const cardioKinds = new Map(
    exercises.filter(isCardioExercise).map((exercise) => [exercise.id, cardioKindOf(exercise)]),
  );

  const resolvedSets = resolveCurrentRows(sets).filter((set) => !set.deletedAt);
  const setsBySessionExercise = new Map<string, SetRow[]>();
  for (const set of resolvedSets) {
    const list = setsBySessionExercise.get(set.sessionExerciseId);
    if (list) {
      list.push(set);
    } else {
      setsBySessionExercise.set(set.sessionExerciseId, [set]);
    }
  }

  const repsExerciseIds = repsAtWeightExerciseIds(exercises);
  const prKindsBySetId = new Map<string, PrKind[]>();
  for (const record of personalRecords) {
    if (record.deletedAt || !record.setId || !isVisiblePr(record, repsExerciseIds)) continue;
    const list = prKindsBySetId.get(record.setId);
    if (list) {
      list.push(record.kind);
    } else {
      prKindsBySetId.set(record.setId, [record.kind]);
    }
  }

  return sessionExercises
    .filter(
      (sessionExercise) => sessionExercise.sessionId === sessionId && !sessionExercise.deletedAt,
    )
    .sort((a, b) => a.position - b.position)
    .map((sessionExercise) => ({
      sessionExerciseId: sessionExercise.id,
      exerciseId: sessionExercise.exerciseId,
      exerciseName: exerciseNames.get(sessionExercise.exerciseId) ?? "Unknown exercise",
      isWarmup: warmupExerciseIds.has(sessionExercise.exerciseId),
      isCardio: cardioKinds.has(sessionExercise.exerciseId),
      cardioKind: cardioKinds.get(sessionExercise.exerciseId) ?? null,
      notes: sessionExercise.notes,
      tempo: canonicalTempo(sessionExercise.tempo),
      sets: (setsBySessionExercise.get(sessionExercise.id) ?? [])
        .sort((a, b) => a.setIndex - b.setIndex)
        .map((set) => ({
          id: set.id,
          setIndex: set.setIndex,
          kind: set.kind,
          weight: set.weight == null ? null : Number(set.weight),
          reps: set.reps,
          durationSeconds: set.durationSeconds,
          distance: set.distance == null ? null : Number(set.distance),
          rpe: set.rpe == null ? null : Number(set.rpe),
          restSeconds: set.restSeconds ?? null,
          restTargetSeconds: set.restTargetSeconds ?? null,
          workSeconds: set.workSeconds ?? null,
          splitSeconds: set.splitSeconds ?? null,
          prKinds: prKindsBySetId.get(set.id) ?? [],
          windowPr: prKindsBySetId.has(set.id) ? null : (windowPrs?.get(set.id) ?? null),
        })),
    }));
}

/**
 * Sets that feed a session's volume and set count: every set of every group
 * except warm-up exercises (jumping jacks, arm circles). Warm-up *sets* are
 * kept here and dropped by `summarizeSession` (LESSONS: working sets only).
 */
export function summaryInputSets(
  groups: readonly {
    isWarmup: boolean;
    sets: readonly Pick<SessionDetailSet, "weight" | "reps" | "kind">[];
  }[],
): { weight: number | null; reps: number | null; kind: string }[] {
  return groups
    .filter((group) => !group.isWarmup)
    .flatMap((group) =>
      group.sets.map((set) => ({
        weight: set.weight == null ? null : Number(set.weight),
        reps: set.reps,
        kind: set.kind,
      })),
    );
}

/** Sets in these groups that earned a 30/60/90 day PR (issue #1038). */
export function countWindowPrs(
  groups: readonly { sets: readonly Pick<SessionDetailSet, "windowPr">[] }[],
): number {
  return groups.reduce(
    (count, group) => count + group.sets.filter((set) => set.windowPr != null).length,
    0,
  );
}

/**
 * A workout's cardio as a whole, when cardio is all it was (issue #1040):
 * those lead with distance and time rather than "0 lb". Null for a workout
 * that lifted something too, or logged nothing.
 */
export function cardioOnlySummary(
  groups: readonly Pick<SessionDetailExercise, "isWarmup" | "cardioKind" | "sets">[],
  unit: DistanceUnit,
): CardioWorkoutSummary | null {
  const logged = groups.filter((group) => !group.isWarmup && group.sets.length > 0);
  if (logged.some((group) => !group.cardioKind)) return null;
  return summarizeCardioWorkout(
    logged.map((group) => ({ kind: group.cardioKind as CardioKind, sets: group.sets })),
    unit,
  );
}
