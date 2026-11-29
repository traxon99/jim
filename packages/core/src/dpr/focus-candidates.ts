import { buildExerciseUsage } from "../exercises/usage";
import type { DprHistoryEntry } from "./decide";
import { DPR_FOCUS_CANDIDATE_COUNT, DPR_FOCUS_WINDOW_DAYS } from "./presets";
import { countsForDpr } from "./set-kinds";

export interface FocusCandidateExercise {
  id: string;
  name: string;
  trackingType: string;
}

export interface FocusCandidate<T extends FocusCandidateExercise = FocusCandidateExercise> {
  exercise: T;
  /** Distinct sessions in the last 90 days. */
  frequency: number;
  lastPerformedAt: Date;
}

const WEIGHTED_TRACKING = new Set(["weight_reps", "weighted_bodyweight"]);

/** PRP calls a weight, so only weighted lifts can be focused (issue #887). */
export function isDprFocusable(exercise: { trackingType: string }): boolean {
  return WEIGHTED_TRACKING.has(exercise.trackingType);
}
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The lifts DPR offers as focus picks (issue #209): the top 10 weighted
 * exercises by distinct sessions in the last 90 days. Ties go to the more
 * recently performed, then by name.
 */
export function focusCandidates<T extends FocusCandidateExercise>(
  sessionExercises: readonly { exerciseId: string; sessionId: string; startedAt: Date }[],
  exercises: readonly T[],
  now: Date,
): FocusCandidate<T>[] {
  const since = now.getTime() - DPR_FOCUS_WINDOW_DAYS * DAY_MS;
  const usage = buildExerciseUsage(
    sessionExercises.filter((se) => {
      const t = se.startedAt.getTime();
      return t >= since && t <= now.getTime();
    }),
  );

  const candidates: FocusCandidate<T>[] = [];
  for (const exercise of exercises) {
    if (!isDprFocusable(exercise)) continue;
    const u = usage.get(exercise.id);
    if (!u) continue;
    candidates.push({ exercise, frequency: u.frequency, lastPerformedAt: u.lastPerformedAt });
  }
  return candidates
    .sort(
      (a, b) =>
        b.frequency - a.frequency ||
        b.lastPerformedAt.getTime() - a.lastPerformedAt.getTime() ||
        a.exercise.name.localeCompare(b.exercise.name),
    )
    .slice(0, DPR_FOCUS_CANDIDATE_COUNT);
}

/** A lift has a recorded weight once a working set of it was logged with one (issue #889). */
export function hasRecordedWeight(
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "sets">[],
  exerciseId: string,
): boolean {
  return history.some(
    (entry) =>
      entry.exerciseId === exerciseId &&
      entry.sets.some((set) => countsForDpr(set.kind) && (set.weight ?? 0) > 0),
  );
}

interface ProgramRoutineSource {
  programId: string;
  routineId: string | null;
  position: number;
  deletedAt: Date | null;
}

interface RoutineExerciseSource {
  routineId: string;
  exerciseId: string;
  position: number;
  deletedAt: Date | null;
}

/**
 * Every exercise in a program's routines, once each, in program then
 * routine order (issue #889). Rest days and deleted rows are skipped.
 */
export function programExerciseIds(
  programId: string,
  programRoutines: readonly ProgramRoutineSource[],
  routineExercises: readonly RoutineExerciseSource[],
): string[] {
  const steps = programRoutines
    .filter((row) => row.programId === programId && !row.deletedAt && row.routineId)
    .sort((a, b) => a.position - b.position);
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    const items = routineExercises
      .filter((row) => row.routineId === step.routineId && !row.deletedAt)
      .sort((a, b) => a.position - b.position);
    for (const item of items) {
      if (seen.has(item.exerciseId)) continue;
      seen.add(item.exerciseId);
      ids.push(item.exerciseId);
    }
  }
  return ids;
}

/**
 * The lifts PRP offers (issue #889): every weighted lift in the program
 * that has a recorded weight, in program order, then the most-used recent
 * lifts that aren't already listed.
 */
export function prpFocusOptions<T extends FocusCandidateExercise>(input: {
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "sets">[];
  usageRows: readonly { exerciseId: string; sessionId: string; startedAt: Date }[];
  exercises: readonly T[];
  programExerciseIds: readonly string[];
  now: Date;
}): T[] {
  const byId = new Map(input.exercises.map((exercise) => [exercise.id, exercise]));
  const options: T[] = [];
  const listed = new Set<string>();
  for (const id of input.programExerciseIds) {
    const exercise = byId.get(id);
    if (!exercise || listed.has(id) || !isDprFocusable(exercise)) continue;
    if (!hasRecordedWeight(input.history, id)) continue;
    listed.add(id);
    options.push(exercise);
  }
  for (const candidate of focusCandidates(input.usageRows, input.exercises, input.now)) {
    if (listed.has(candidate.exercise.id)) continue;
    listed.add(candidate.exercise.id);
    options.push(candidate.exercise);
  }
  return options;
}
