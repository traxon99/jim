import type { SessionIntensity } from "../dpr/decide";
import { resolveCurrentRows } from "../sync/supersede";
import {
  EMPTY_PRIOR_BESTS,
  type PrCandidate,
  detectPersonalRecords,
  foldIntoPriorBests,
} from "./personal-records";
import { RPE_MAX, RPE_MIN } from "./rpe";
import { setValuesProblem } from "./set-limits";

/**
 * Editing a finished workout after the fact (issue #882). The phone and the
 * MCP server both turn the workout as it is now into a `WorkoutDraft`, let the
 * user (or Claude) change it, and hand the draft back to `planWorkoutEdit`,
 * which says which rows to write. Sets stay append-only (ADR-003): a changed
 * set is a new row superseding the old one, a removed set a tombstone, so
 * nothing here ever asks for an UPDATE of a set. Sessions and their
 * exercises are last-write-wins rows and are simply rewritten.
 */

type SetKind = "warmup" | "working" | "drop" | "failure";

/** The set columns editing reads and writes; app and server rows both fit. */
export interface EditableSetRow {
  id: string;
  userId: string;
  sessionExerciseId: string;
  setIndex: number;
  kind: SetKind;
  weight: string | null;
  reps: number | null;
  durationSeconds: number | null;
  distance: string | null;
  rpe: string | null;
  rir: number | null;
  restSeconds: number | null;
  restTargetSeconds: number | null;
  workSeconds: number | null;
  /** A calibration set (issue #912); absent on rows cached before the column. */
  calibration?: boolean;
  completedAt: Date;
  supersedesId: string | null;
  deletedAt: Date | null;
  serverSeq: number;
}

export interface EditableSessionExerciseRow {
  id: string;
  userId: string;
  sessionId: string;
  exerciseId: string;
  position: number;
  supersetGroup: number | null;
  notes: string | null;
  restSeconds: number | null;
  tempo?: string | null;
  deletedAt: Date | null;
}

export interface EditableSessionRow {
  id: string;
  userId: string;
  name: string | null;
  notes: string | null;
  startedAt: Date;
  endedAt: Date | null;
  routineId: string | null;
  gymId?: string | null;
  intensity: SessionIntensity | null;
  bodyweight: string | null;
  deletedAt: Date | null;
}

export interface DraftSet {
  /** The set's current row id; null for a set added while editing. */
  setId: string | null;
  kind: SetKind;
  weight: number | null;
  reps: number | null;
  rpe: number | null;
  rir: number | null;
  durationSeconds: number | null;
  distance: number | null;
  /** A calibration set (issue #912); absent reads as not one. */
  calibration?: boolean;
}

export interface DraftExercise {
  /** Null for an exercise added while editing. */
  sessionExerciseId: string | null;
  exerciseId: string;
  notes: string | null;
  restSeconds: number | null;
  tempo: string | null;
  supersetGroup: number | null;
  sets: DraftSet[];
}

export interface WorkoutDraft {
  name: string | null;
  notes: string | null;
  startedAt: Date;
  endedAt: Date;
  routineId: string | null;
  gymId: string | null;
  intensity: SessionIntensity | null;
  bodyweight: number | null;
  exercises: DraftExercise[];
}

function numberOrNull(value: string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textOrNull(value: number | null): string | null {
  return value == null ? null : String(value);
}

function draftSetOf(set: EditableSetRow): DraftSet {
  return {
    setId: set.id,
    kind: set.kind,
    weight: numberOrNull(set.weight),
    reps: set.reps,
    rpe: numberOrNull(set.rpe),
    rir: set.rir,
    durationSeconds: set.durationSeconds,
    distance: numberOrNull(set.distance),
    calibration: set.calibration === true,
  };
}

/**
 * The workout as it stands: its exercises in order, each with its current
 * (resolved, not deleted) sets in set order. `sets` may hold every raw row of
 * the session's exercises, superseded ones included.
 */
export function draftFromWorkout(
  session: EditableSessionRow,
  sessionExercises: readonly EditableSessionExerciseRow[],
  sets: readonly EditableSetRow[],
): WorkoutDraft {
  const current = resolveCurrentRows(sets).filter((set) => !set.deletedAt);
  const exercises = sessionExercises
    .filter((item) => item.sessionId === session.id && !item.deletedAt)
    .sort((a, b) => a.position - b.position)
    .map((item) => ({
      sessionExerciseId: item.id,
      exerciseId: item.exerciseId,
      notes: item.notes,
      restSeconds: item.restSeconds,
      tempo: item.tempo ?? null,
      supersetGroup: item.supersetGroup,
      sets: current
        .filter((set) => set.sessionExerciseId === item.id)
        .sort(
          (a, b) => a.setIndex - b.setIndex || a.completedAt.getTime() - b.completedAt.getTime(),
        )
        .map(draftSetOf),
    }));
  return {
    name: session.name,
    notes: session.notes,
    startedAt: session.startedAt,
    endedAt: session.endedAt ?? session.startedAt,
    routineId: session.routineId,
    gymId: session.gymId ?? null,
    intensity: session.intensity,
    bodyweight: numberOrNull(session.bodyweight),
    exercises,
  };
}

export interface ValidateDraftOptions {
  now: Date;
  /** When the workout in progress (if any) started; a finished one can't overlap it. */
  activeStartedAt?: Date | null;
}

/** The latest a kept set lands once the workout moves to `draft.startedAt`. */
function lastKeptSetAt(
  draft: WorkoutDraft,
  originalStartedAt: Date,
  sets: readonly EditableSetRow[],
): Date | null {
  const delta = draft.startedAt.getTime() - originalStartedAt.getTime();
  const byId = new Map(sets.map((set) => [set.id, set]));
  let last: number | null = null;
  for (const exercise of draft.exercises) {
    for (const set of exercise.sets) {
      const row = set.setId ? byId.get(set.setId) : undefined;
      if (!row) continue;
      const at = row.completedAt.getTime() + delta;
      if (last === null || at > last) last = at;
    }
  }
  return last === null ? null : new Date(last);
}

/**
 * Why the draft can't be saved, in words for the user, or null when it can.
 * Checked before anything is written.
 */
export function workoutDraftProblem(
  draft: WorkoutDraft,
  original: EditableSessionRow,
  sets: readonly EditableSetRow[],
  options: ValidateDraftOptions,
): string | null {
  if (Number.isNaN(draft.startedAt.getTime()) || Number.isNaN(draft.endedAt.getTime())) {
    return "Pick a date and time.";
  }
  if (draft.endedAt.getTime() <= draft.startedAt.getTime()) {
    return "The workout has to last at least a minute.";
  }
  if (draft.endedAt.getTime() > options.now.getTime()) {
    return "A finished workout can't end in the future.";
  }
  const active = options.activeStartedAt;
  if (active && draft.endedAt.getTime() > active.getTime()) {
    return "That overlaps the workout you're doing now.";
  }
  const lastSet = lastKeptSetAt(draft, original.startedAt, sets);
  if (lastSet && lastSet.getTime() > draft.endedAt.getTime()) {
    return "The workout can't end before its last set.";
  }
  if (draft.bodyweight != null && !(draft.bodyweight > 0 && draft.bodyweight < 10_000)) {
    return "Bodyweight must be a positive number.";
  }
  let setCount = 0;
  for (const exercise of draft.exercises) {
    for (const set of exercise.sets) {
      setCount++;
      const problem = setValuesProblem(set);
      if (problem) return problem;
      if (set.rpe != null && !(set.rpe >= RPE_MIN && set.rpe <= RPE_MAX)) {
        return `RPE must be ${RPE_MIN} to ${RPE_MAX}.`;
      }
    }
  }
  if (setCount === 0) return "A workout needs at least one set. Delete it instead.";
  return null;
}

export interface PlanWorkoutEditInput<
  S extends EditableSessionRow,
  E extends EditableSessionExerciseRow,
  T extends EditableSetRow,
> {
  session: S;
  /** Every row of the session's exercises, deleted ones included. */
  sessionExercises: readonly E[];
  /** Every raw set row of the session's exercises, superseded ones included. */
  sets: readonly T[];
  draft: WorkoutDraft;
  now: Date;
  newId: () => string;
}

export interface WorkoutEditPlan<
  S extends EditableSessionRow,
  E extends EditableSessionExerciseRow,
  T extends EditableSetRow,
> {
  /** The session rewritten, or null when nothing about it changed. */
  session: S | null;
  /** Session exercises to write: changed, added, removed (tombstoned) or restored. */
  sessionExercises: E[];
  /** New set rows: superseding edits, tombstones and added sets. Never an update. */
  sets: T[];
  /** Each set the edit superseded → the row that now stands for it. */
  setIdMap: Map<string, string>;
  /** Each exercise added while editing (by draft index) → its new session exercise id. */
  addedSessionExerciseIds: Map<number, string>;
  /** Exercises whose sets changed, so their PRs need checking again. */
  affectedExerciseIds: string[];
  /** The earliest moment a change touches, old or new; PRs from here on are re-checked. */
  affectedFrom: Date | null;
}

function sameSetValues(row: EditableSetRow, set: DraftSet): boolean {
  return (
    row.kind === set.kind &&
    numberOrNull(row.weight) === set.weight &&
    row.reps === set.reps &&
    numberOrNull(row.rpe) === set.rpe &&
    row.rir === set.rir &&
    row.durationSeconds === set.durationSeconds &&
    numberOrNull(row.distance) === set.distance &&
    (row.calibration === true) === (set.calibration === true)
  );
}

/**
 * The rows that turn the workout into `draft`. Pure: the caller writes them
 * (with its own `updatedAt`/`deviceId` stamping for the LWW rows) and then
 * re-checks PRs for `affectedExerciseIds` with `recomputePersonalRecords`.
 *
 * Moving the start moves every kept set by the same amount, because every
 * day-keyed report (calendar, e1RM by day, streaks) reads `completedAt`. A
 * set added while editing lands a second after the last set of its lift, or
 * of the workout, and never after the end.
 */
export function planWorkoutEdit<
  S extends EditableSessionRow,
  E extends EditableSessionExerciseRow,
  T extends EditableSetRow,
>(input: PlanWorkoutEditInput<S, E, T>): WorkoutEditPlan<S, E, T> {
  const { session, draft, now, newId } = input;
  const delta = draft.startedAt.getTime() - session.startedAt.getTime();
  const shift = (date: Date) => new Date(date.getTime() + delta);

  // Tips of every chain, tombstones included, so a draft can bring back a
  // set an earlier edit removed (Undo).
  const tips = resolveCurrentRows(input.sets);
  const tipById = new Map(tips.map((set) => [set.id, set]));
  const exerciseRows = input.sessionExercises.filter((item) => item.sessionId === session.id);
  const exerciseById = new Map(exerciseRows.map((item) => [item.id, item]));

  const newSets: T[] = [];
  const setIdMap = new Map<string, string>();
  const writeExercises: E[] = [];
  const addedSessionExerciseIds = new Map<number, string>();
  const affected = new Set<string>();
  let affectedFrom: number | null = null;
  const touch = (exerciseId: string, ...times: Date[]) => {
    affected.add(exerciseId);
    for (const time of times) {
      const ms = time.getTime();
      if (affectedFrom === null || ms < affectedFrom) affectedFrom = ms;
    }
  };

  const keptSessionExerciseIds = new Set<string>();
  const keptSetIds = new Set<string>();

  // Where added sets go: after the latest kept set, never past the end.
  let sessionLast: number | null = null;
  for (const exercise of draft.exercises) {
    for (const set of exercise.sets) {
      const row = set.setId ? tipById.get(set.setId) : undefined;
      if (!row) continue;
      const at = row.completedAt.getTime() + delta;
      if (sessionLast === null || at > sessionLast) sessionLast = at;
    }
  }
  const endMs = draft.endedAt.getTime();
  let addedCount = 0;

  draft.exercises.forEach((exercise, position) => {
    const existing = exercise.sessionExerciseId
      ? exerciseById.get(exercise.sessionExerciseId)
      : undefined;
    const sessionExerciseId = existing?.id ?? newId();
    if (!existing) addedSessionExerciseIds.set(position, sessionExerciseId);
    keptSessionExerciseIds.add(sessionExerciseId);

    const replaced = existing != null && existing.exerciseId !== exercise.exerciseId;
    const exerciseChanged =
      !existing ||
      existing.deletedAt != null ||
      replaced ||
      existing.position !== position ||
      existing.supersetGroup !== exercise.supersetGroup ||
      existing.notes !== exercise.notes ||
      existing.restSeconds !== exercise.restSeconds ||
      (existing.tempo ?? null) !== exercise.tempo;
    if (exerciseChanged) {
      const base = (existing ?? {
        id: sessionExerciseId,
        userId: session.userId,
        sessionId: session.id,
      }) as E;
      writeExercises.push({
        ...base,
        exerciseId: exercise.exerciseId,
        position,
        supersetGroup: exercise.supersetGroup,
        notes: exercise.notes,
        restSeconds: exercise.restSeconds,
        tempo: exercise.tempo,
        deletedAt: null,
      });
    }

    let exerciseLast: number | null = null;
    let maxIndex = -1;
    for (const tip of tips) {
      if (tip.sessionExerciseId !== sessionExerciseId) continue;
      maxIndex = Math.max(maxIndex, tip.setIndex);
    }
    for (const set of exercise.sets) {
      const row = set.setId ? tipById.get(set.setId) : undefined;
      if (!row || row.sessionExerciseId !== sessionExerciseId) continue;
      const at = row.completedAt.getTime() + delta;
      if (exerciseLast === null || at > exerciseLast) exerciseLast = at;
    }

    for (const set of exercise.sets) {
      const row = set.setId ? tipById.get(set.setId) : undefined;
      if (row && row.sessionExerciseId === sessionExerciseId) {
        keptSetIds.add(row.id);
        const unchanged = row.deletedAt == null && delta === 0 && sameSetValues(row, set);
        // Replacing the lift moves the set's history from one exercise to the other.
        if (replaced && existing) {
          touch(existing.exerciseId, row.completedAt);
          touch(exercise.exerciseId, row.completedAt);
        }
        if (unchanged) continue;
        const id = newId();
        newSets.push({
          ...row,
          id,
          kind: set.kind,
          weight: textOrNull(set.weight),
          reps: set.reps,
          rpe: textOrNull(set.rpe),
          rir: set.rir,
          durationSeconds: set.durationSeconds,
          distance: textOrNull(set.distance),
          calibration: set.calibration === true,
          completedAt: shift(row.completedAt),
          supersedesId: row.id,
          deletedAt: null,
          serverSeq: 0,
        });
        setIdMap.set(row.id, id);
        touch(exercise.exerciseId, row.completedAt, shift(row.completedAt));
        continue;
      }
      // Added while editing.
      addedCount++;
      const base = exerciseLast ?? sessionLast ?? draft.startedAt.getTime();
      const at = new Date(Math.min(base + 1000 * addedCount, endMs));
      maxIndex++;
      const id = newId();
      newSets.push({
        id,
        userId: session.userId,
        sessionExerciseId,
        setIndex: maxIndex,
        kind: set.kind,
        weight: textOrNull(set.weight),
        reps: set.reps,
        rpe: textOrNull(set.rpe),
        rir: set.rir,
        durationSeconds: set.durationSeconds,
        distance: textOrNull(set.distance),
        restSeconds: null,
        restTargetSeconds: null,
        workSeconds: null,
        calibration: set.calibration === true,
        completedAt: at,
        supersedesId: null,
        deletedAt: null,
        serverSeq: 0,
      } as T);
      touch(exercise.exerciseId, at);
    }
  });

  // Everything the draft dropped: the exercise is tombstoned, and so is each
  // of its sets, so no reader that skips the exercise check counts them.
  for (const item of exerciseRows) {
    if (keptSessionExerciseIds.has(item.id) || item.deletedAt) continue;
    writeExercises.push({ ...item, deletedAt: now });
  }
  for (const tip of tips) {
    if (tip.deletedAt || keptSetIds.has(tip.id)) continue;
    if (!exerciseById.has(tip.sessionExerciseId)) continue;
    const owner = exerciseById.get(tip.sessionExerciseId);
    const id = newId();
    newSets.push({ ...tip, id, supersedesId: tip.id, deletedAt: now, serverSeq: 0 });
    setIdMap.set(tip.id, id);
    if (owner) touch(owner.exerciseId, tip.completedAt);
  }

  const bodyweight = textOrNull(draft.bodyweight);
  const sessionChanged =
    session.name !== draft.name ||
    session.notes !== draft.notes ||
    session.startedAt.getTime() !== draft.startedAt.getTime() ||
    (session.endedAt?.getTime() ?? null) !== draft.endedAt.getTime() ||
    session.routineId !== draft.routineId ||
    (session.gymId ?? null) !== draft.gymId ||
    session.intensity !== draft.intensity ||
    numberOrNull(session.bodyweight) !== draft.bodyweight;
  const sessionRow = sessionChanged
    ? {
        ...session,
        name: draft.name,
        notes: draft.notes,
        startedAt: draft.startedAt,
        endedAt: draft.endedAt,
        routineId: draft.routineId,
        gymId: draft.gymId,
        intensity: draft.intensity,
        bodyweight,
      }
    : null;
  // A new effort pick changes how PRP reads this workout's lifts.
  if (sessionRow && session.intensity !== draft.intensity) {
    for (const exercise of draft.exercises) touch(exercise.exerciseId, draft.startedAt);
  }

  return {
    session: sessionRow,
    sessionExercises: writeExercises,
    sets: newSets,
    setIdMap,
    addedSessionExerciseIds,
    affectedExerciseIds: [...affected],
    affectedFrom: affectedFrom === null ? null : new Date(affectedFrom),
  };
}

/**
 * The draft that undoes an edit: the workout as it was before, with each set
 * pointed at the row that now stands for it, so saving it supersedes the
 * edit's rows (and brings back removed sets) rather than touching history.
 * What the edit added is absent, so saving this removes it.
 */
export function undoDraftFor(
  before: WorkoutDraft,
  plan: Pick<WorkoutEditPlan<never, never, never>, "setIdMap">,
): WorkoutDraft {
  return {
    ...before,
    exercises: before.exercises.map((exercise) => ({
      ...exercise,
      sets: exercise.sets.map((set) => ({
        ...set,
        setId: set.setId ? (plan.setIdMap.get(set.setId) ?? set.setId) : null,
      })),
    })),
  };
}

export interface PrHistorySet {
  id: string;
  weight: number | null;
  reps: number | null;
  completedAt: Date;
}

export interface ExistingPr {
  id: string;
  setId: string | null;
  kind: string;
  achievedAt: Date;
}

export interface RecomputePrsInput<P extends ExistingPr> {
  /**
   * The exercise's whole history: current, not deleted, working (not
   * warm-up) sets of workouts that aren't deleted.
   */
  history: readonly PrHistorySet[];
  /** The exercise's PR rows that aren't deleted. */
  existing: readonly P[];
  /** Sets from here on are checked again. */
  from: Date;
  repsAtWeight: boolean;
  /** False for warm-up and cardio exercises, which never hold PRs. */
  eligible: boolean;
}

export interface PrChanges<P extends ExistingPr> {
  retire: P[];
  add: { setId: string; candidate: PrCandidate; achievedAt: Date }[];
}

/**
 * Re-checks an exercise's PRs after an edit (issue #882), the way they were
 * first found (`detectPersonalRecords` against every earlier set), for every
 * set from `from` on. PR rows on sets that no longer stand (superseded or
 * deleted) and dated from `from` on are retired too; PRs before `from` are
 * left alone, since nothing before it changed.
 */
export function recomputePersonalRecords<P extends ExistingPr>(
  input: RecomputePrsInput<P>,
): PrChanges<P> {
  const history = [...input.history].sort(
    (a, b) => a.completedAt.getTime() - b.completedAt.getTime() || (a.id < b.id ? -1 : 1),
  );
  const fromMs = input.from.getTime();
  const historyIds = new Set(history.map((set) => set.id));

  const wanted = new Map<string, { setId: string; candidate: PrCandidate; achievedAt: Date }>();
  if (input.eligible) {
    const prior = { ...EMPTY_PRIOR_BESTS, repsAtWeight: {} };
    for (const set of history) {
      if (set.completedAt.getTime() >= fromMs) {
        for (const candidate of detectPersonalRecords(set, prior, {
          repsAtWeight: input.repsAtWeight,
        })) {
          wanted.set(`${set.id}|${candidate.kind}`, {
            setId: set.id,
            candidate,
            achievedAt: set.completedAt,
          });
        }
      }
      foldIntoPriorBests(prior, set);
    }
  }

  const completedAtById = new Map(history.map((set) => [set.id, set.completedAt.getTime()]));
  const retire: P[] = [];
  for (const pr of input.existing) {
    const standing = pr.setId != null && historyIds.has(pr.setId);
    if (!standing) {
      if (pr.achievedAt.getTime() >= fromMs || !input.eligible) retire.push(pr);
      continue;
    }
    const setAt = completedAtById.get(pr.setId as string) ?? 0;
    if (setAt < fromMs) {
      if (!input.eligible) retire.push(pr);
      continue;
    }
    const key = `${pr.setId}|${pr.kind}`;
    if (wanted.has(key)) wanted.delete(key);
    else retire.push(pr);
  }
  return { retire, add: [...wanted.values()] };
}

export interface EditablePainCheckin {
  id: string;
  injuryId: string;
  day: string;
  painLevel: number;
  deletedAt: Date | null;
}

export interface PainPlan<P extends EditablePainCheckin> {
  /** Existing rows to write as they now are: a new level, a new day, or a tombstone. */
  write: P[];
  /** Check-ins to create: one injury's level on a day it had none. */
  create: { injuryId: string; day: string; painLevel: number }[];
}

/**
 * Pain check-ins live on days, not workouts (issue #627). Editing a workout
 * sets the levels of its day's check-ins (`levels`, by injury); moving the
 * workout to another day moves them along (the same row, a new day), unless
 * the new day already has a check-in for that injury, which then stays as it
 * is and the old day's is retired.
 */
export function planPainEdit<P extends EditablePainCheckin>(
  checkins: readonly P[],
  fromDay: string,
  toDay: string,
  levels: ReadonlyMap<string, number>,
  now: Date,
): PainPlan<P> {
  const live = checkins.filter((row) => !row.deletedAt);
  const onDay = (day: string, injuryId: string) =>
    live.find((row) => row.day === day && row.injuryId === injuryId);
  const write: P[] = [];
  const create: PainPlan<P>["create"] = [];
  const injuryIds = new Set<string>([
    ...live.filter((row) => row.day === fromDay).map((row) => row.injuryId),
    ...levels.keys(),
  ]);
  for (const injuryId of injuryIds) {
    const source = onDay(fromDay, injuryId);
    const level = levels.get(injuryId) ?? source?.painLevel;
    if (level == null) continue;
    if (fromDay === toDay) {
      if (!source) create.push({ injuryId, day: toDay, painLevel: level });
      else if (source.painLevel !== level) write.push({ ...source, painLevel: level });
      continue;
    }
    const target = onDay(toDay, injuryId);
    if (target) {
      if (source) write.push({ ...source, deletedAt: now });
    } else if (source) {
      write.push({ ...source, day: toDay, painLevel: level });
    } else {
      create.push({ injuryId, day: toDay, painLevel: level });
    }
  }
  return { write, create };
}
