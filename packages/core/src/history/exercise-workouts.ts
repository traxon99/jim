import { type EstimateOneRepMaxOptions, estimateOneRepMax } from "../one-rep-max";

/** A logged set of one exercise, tagged with the workout it belongs to. */
export interface ExerciseWorkoutSet {
  sessionId: string;
  completedAt: Date;
  weight: number | null;
  reps: number | null;
}

/** One workout's sets of one exercise, for the exercise card's History tab (#1032). */
export interface ExerciseWorkout<S extends ExerciseWorkoutSet> {
  sessionId: string;
  /** When its first set was logged. */
  date: Date;
  /** In the order they were done. */
  sets: S[];
  /** The best estimated 1RM among its sets, or null without a weighted set. */
  oneRepMax: number | null;
  /** Weight × reps over its sets. */
  volume: number;
  /** Its 1RM beat every earlier workout's (never the first one). */
  isRecord: boolean;
}

/**
 * Groups one exercise's sets by workout, newest workout first, with each
 * workout's best e1RM, volume and whether that e1RM was a new best.
 */
export function groupExerciseWorkouts<S extends ExerciseWorkoutSet>(
  sets: readonly S[],
  options: EstimateOneRepMaxOptions = {},
): ExerciseWorkout<S>[] {
  const bySession = new Map<string, S[]>();
  for (const set of sets) {
    const group = bySession.get(set.sessionId);
    if (group) group.push(set);
    else bySession.set(set.sessionId, [set]);
  }

  const workouts = [...bySession.entries()].map(([sessionId, group]) => {
    const ordered = [...group].sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
    let oneRepMax: number | null = null;
    let volume = 0;
    for (const set of ordered) {
      if (set.weight == null || set.reps == null || set.weight <= 0 || set.reps <= 0) continue;
      volume += set.weight * set.reps;
      const estimate = estimateOneRepMax(set.weight, set.reps, options);
      if (oneRepMax === null || estimate > oneRepMax) oneRepMax = estimate;
    }
    return {
      sessionId,
      date: ordered[0]?.completedAt ?? new Date(0),
      sets: ordered,
      oneRepMax,
      volume,
      isRecord: false,
    };
  });

  workouts.sort((a, b) => a.date.getTime() - b.date.getTime());
  let best: number | null = null;
  for (const workout of workouts) {
    if (workout.oneRepMax === null) continue;
    workout.isRecord = best !== null && workout.oneRepMax > best;
    if (best === null || workout.oneRepMax > best) best = workout.oneRepMax;
  }
  return workouts.reverse();
}

/**
 * A workout's weighted sets on one line, the weight said once per run of
 * sets at it: "187.5 × 8, 8, 7", or "185 × 8 · 190 × 6, 5". Sets without
 * both a weight and reps are left out; null when none has both.
 */
export function setRunsLine(sets: readonly { weight: number | null; reps: number | null }[]) {
  const runs: { weight: number; reps: number[] }[] = [];
  for (const set of sets) {
    if (set.weight == null || set.reps == null) continue;
    const weight = Number(set.weight);
    const last = runs.at(-1);
    if (last && last.weight === weight) last.reps.push(set.reps);
    else runs.push({ weight, reps: [set.reps] });
  }
  if (runs.length === 0) return null;
  return runs.map((run) => `${run.weight} × ${run.reps.join(", ")}`).join(" · ");
}

/**
 * How far the latest e1RM is from the earliest one within `days` before it,
 * for the exercise card's gain chip (#1032). Null with nothing to compare to.
 */
export function oneRepMaxGain(
  points: readonly { date: Date; estimatedOneRepMax: number }[],
  days = 42,
): number | null {
  const latest = points.at(-1);
  if (!latest || points.length < 2) return null;
  const from = latest.date.getTime() - days * 86_400_000;
  const start = points.find((point) => point.date.getTime() >= from && point !== latest);
  if (!start) return null;
  return latest.estimatedOneRepMax - start.estimatedOneRepMax;
}
