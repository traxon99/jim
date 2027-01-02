import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, type PersonalRecordRow, type SetRow, db } from "@/lib/db/schema";
import { writeSetAndRecheckPrs } from "@/lib/sessions/recheck-prs";
import { DEFAULT_SETTINGS } from "@/lib/settings/defaults";
import { getDeviceId } from "@/lib/sync/engine";
import {
  type PrCandidate,
  type SetValuesToCheck,
  type WindowPr,
  computePriorBests,
  deletedSessionExerciseIds,
  detectPersonalRecords,
  detectWindowPr,
  isCardioExercise,
  isVisiblePrKind,
  isWarmupExercise,
  resolveCurrentRows,
  restTakenSeconds,
  setValuesProblem,
  tracksRepsAtWeight,
  uuidv7,
} from "@jim/core";

async function historicalWeightReps(
  database: JimDatabase,
  exerciseId: string,
  excludeSetId?: string,
): Promise<{ weight: number | null; reps: number | null; completedAt: Date }[]> {
  const sessionExercises = await database.sessionExercises
    .where("exerciseId")
    .equals(exerciseId)
    .toArray();
  // A deleted workout's sets aren't history to beat (issue #200).
  const sessions = await database.sessions.bulkGet([
    ...new Set(sessionExercises.map((se) => se.sessionId)),
  ]);
  const deleted = deletedSessionExerciseIds(
    sessions.filter((session) => session != null),
    sessionExercises,
  );
  const sessionExerciseIds = sessionExercises.map((se) => se.id).filter((id) => !deleted.has(id));
  if (sessionExerciseIds.length === 0) return [];

  const rawSets = await database.sets
    .where("sessionExerciseId")
    .anyOf(sessionExerciseIds)
    .toArray();
  return resolveCurrentRows(rawSets)
    .filter((set) => !set.deletedAt && set.kind !== "warmup" && set.id !== excludeSetId)
    .map((set) => ({
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      completedAt: set.completedAt,
    }));
}

async function detectAndRecordPrs(
  database: JimDatabase,
  userId: string,
  exerciseId: string,
  set: SetRow,
  repsAtWeight: boolean,
  deviceId: string,
  now: Date,
): Promise<{ prs: PrCandidate[]; windowPr: WindowPr | null }> {
  const history = await historicalWeightReps(database, exerciseId, set.id);
  const prior = computePriorBests(history);
  const candidate = { weight: set.weight == null ? null : Number(set.weight), reps: set.reps };
  const prs = detectPersonalRecords(candidate, prior, { repsAtWeight });
  // A 30/60/90 day PR (issue #1038) only when the set shows no all-time PR.
  const windowPr = prs.some((pr) => isVisiblePrKind(pr.kind))
    ? null
    : detectWindowPr({ ...candidate, completedAt: set.completedAt }, history, { repsAtWeight });

  for (const pr of prs) {
    const record: PersonalRecordRow = {
      id: uuidv7(),
      userId,
      exerciseId,
      kind: pr.kind,
      value: String(pr.value),
      setId: set.id,
      achievedAt: now,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    };
    await mutate("personalRecords", record, database);
  }

  return { prs, windowPr };
}

interface RestBefore {
  restSeconds: number | null;
  restTargetSeconds: number | null;
}

const NO_REST: RestBefore = { restSeconds: null, restTargetSeconds: null };

/**
 * Rest taken before a set about to be logged (issue #233): the time since
 * the session's latest set, against the rest the timer ran after that set —
 * the exercise's own rest for this workout, else its routine's target rest,
 * else the default (the same rule session-exercise-section uses to start
 * the timer). Warm-up exercises have no rest timer, so a set logged after
 * one, or of one, has no rest; nor does one after an exercise set to no rest,
 * or one that follows its superset partner mid-round (issue #228: the rest
 * comes after each round, not each set).
 */
async function restBeforeNewSet(
  database: JimDatabase,
  sessionExerciseId: string,
  exerciseIsWarmup: boolean,
  now: Date,
): Promise<RestBefore> {
  if (exerciseIsWarmup) return NO_REST;
  const sessionExercise = await database.sessionExercises.get(sessionExerciseId);
  if (!sessionExercise) return NO_REST;
  const siblings = (
    await database.sessionExercises.where("sessionId").equals(sessionExercise.sessionId).toArray()
  ).filter((se) => !se.deletedAt);
  const rawSets = await database.sets
    .where("sessionExerciseId")
    .anyOf(siblings.map((se) => se.id))
    .toArray();
  let previous: SetRow | null = null;
  for (const set of resolveCurrentRows(rawSets)) {
    if (set.deletedAt) continue;
    if (!previous || set.completedAt > previous.completedAt) previous = set;
  }
  if (!previous) return NO_REST;
  const { sessionExerciseId: previousSessionExerciseId, completedAt } = previous;

  const previousItem = siblings.find((se) => se.id === previousSessionExerciseId);
  if (!previousItem) return NO_REST;
  // Moving on to a later member of the same superset is mid-round (no
  // timer); coming back to an earlier one starts the next round, after rest.
  const midRound =
    previousItem.supersetGroup != null &&
    previousItem.supersetGroup === sessionExercise.supersetGroup &&
    sessionExercise.position > previousItem.position;
  if (midRound) return NO_REST;
  const previousExerciseId = previousItem.exerciseId;
  const previousExercise = await database.exercises.get(previousExerciseId);
  if (previousExercise && isWarmupExercise(previousExercise)) return NO_REST;

  const session = await database.sessions.get(sessionExercise.sessionId);
  const routineItem = session?.routineId
    ? (await database.routineExercises.where("routineId").equals(session.routineId).toArray()).find(
        (item) => !item.deletedAt && item.exerciseId === previousExerciseId,
      )
    : undefined;
  const settings = (await database.settings.get("me")) ?? DEFAULT_SETTINGS;
  const restTargetSeconds =
    previousItem.restSeconds ??
    routineItem?.targetRestSeconds ??
    (Number(settings.defaultRestSeconds) || 90);
  if (restTargetSeconds <= 0) return NO_REST;
  return { restSeconds: restTakenSeconds(completedAt, now), restTargetSeconds };
}

/**
 * A set value the server can't store (issue #500), e.g. a fat-fingered
 * 100000 lb. Thrown before anything is queued, so it can never sit in the
 * outbox failing every push; the message is written for the user.
 */
export class SetValueError extends Error {}

function assertSetValuesFit(values: SetValuesToCheck): void {
  const problem = setValuesProblem(values);
  if (problem) throw new SetValueError(problem);
}

export interface CompleteSetInput {
  userId: string;
  sessionExerciseId: string;
  exerciseId: string;
  setIndex: number;
  kind: SetRow["kind"];
  weight: number | null;
  reps: number | null;
  rpe?: number | null;
  /** For time-tracked exercises, e.g. a held stretch (issue #59) or a bag round (issue #423). */
  durationSeconds?: number | null;
  /** For cardio (issue #423), in the user's distance unit (km with kg, miles with lb). */
  distance?: number | null;
  /** Seconds per full mile or km, when GPS tracked it (issue #1040). */
  splitSeconds?: number[] | null;
  /** How long the set took, from the working set timer (issue #634). */
  workSeconds?: number | null;
  /** The calibration set PRP asked for, or one the lifter marked (issue #912). */
  calibration?: boolean;
}

export interface CompleteSetResult {
  set: SetRow;
  prs: PrCandidate[];
  /** The 30/60/90 day PR the set earned, when it's no all-time PR (issue #1038). */
  windowPr: WindowPr | null;
}

/**
 * Logs a brand-new set and checks it against this exercise's history for a
 * PR, live (STORIES.md S6). Warm-ups are tracked for frequency, not
 * progress (issue #59), so they never produce PRs — nor do warm-up sets of
 * a working exercise (issue #352), nor cardio (issue #423).
 */
export async function completeSet(
  input: CompleteSetInput,
  database: JimDatabase = db,
): Promise<CompleteSetResult> {
  assertSetValuesFit(input);
  const deviceId = await getDeviceId(database);
  const now = new Date();
  const exercise = await database.exercises.get(input.exerciseId);
  const exerciseIsWarmup = exercise != null && isWarmupExercise(exercise);
  const rest = await restBeforeNewSet(database, input.sessionExerciseId, exerciseIsWarmup, now);

  const set: SetRow = {
    id: uuidv7(),
    userId: input.userId,
    sessionExerciseId: input.sessionExerciseId,
    setIndex: input.setIndex,
    kind: input.kind,
    weight: input.weight == null ? null : String(input.weight),
    reps: input.reps,
    durationSeconds: input.durationSeconds ?? null,
    distance: input.distance == null ? null : String(input.distance),
    rpe: input.rpe == null ? null : String(input.rpe),
    rir: null,
    restSeconds: rest.restSeconds,
    restTargetSeconds: rest.restTargetSeconds,
    workSeconds: input.workSeconds ?? null,
    splitSeconds: input.splitSeconds?.length ? input.splitSeconds : null,
    calibration: input.calibration === true,
    completedAt: now,
    supersedesId: null,
    deletedAt: null,
    serverSeq: 0,
  };
  await mutate("sets", set, database);

  // Cardio's records (longest distance/time, fastest pace) are computed
  // from set history where they're shown (issue #423), not stored as PRs.
  const exerciseIsCardio = exercise != null && isCardioExercise(exercise);
  if (exerciseIsWarmup || exerciseIsCardio || set.kind === "warmup") {
    return { set, prs: [], windowPr: null };
  }

  const { prs, windowPr } = await detectAndRecordPrs(
    database,
    input.userId,
    input.exerciseId,
    set,
    tracksRepsAtWeight(exercise?.trackingType),
    deviceId,
    now,
  );
  return { set, prs, windowPr };
}

export interface EditSetInput {
  original: SetRow;
  weight: number | null;
  reps: number | null;
  kind: SetRow["kind"];
  rpe?: number | null;
}

/**
 * ADR-003: sets are append-only — an edit inserts a new row carrying
 * `supersedesId` rather than UPDATEing. The exercise's PRs are re-checked
 * from the set on (issue #1041), so a typo fixed mid-workout takes its PR
 * with it.
 */
export async function editSet(input: EditSetInput, database: JimDatabase = db): Promise<SetRow> {
  assertSetValuesFit(input);
  const updated: SetRow = {
    ...input.original,
    id: uuidv7(),
    weight: input.weight == null ? null : String(input.weight),
    reps: input.reps,
    kind: input.kind,
    rpe: input.rpe == null ? null : String(input.rpe),
    supersedesId: input.original.id,
    deletedAt: null,
  };
  await writeSetAndRecheckPrs(updated, database);
  return updated;
}

/**
 * Quick set-type change (issue #161: tapping the set number opens a menu of
 * set types) — same append-only supersede as `editSet`, but touches nothing
 * else about the set.
 */
export async function updateSetKind(
  original: SetRow,
  kind: SetRow["kind"],
  database: JimDatabase = db,
): Promise<SetRow> {
  const updated: SetRow = {
    ...original,
    id: uuidv7(),
    kind,
    supersedesId: original.id,
    deletedAt: null,
  };
  // A set turned into a warm-up stops counting for PRs, and back again.
  await writeSetAndRecheckPrs(updated, database);
  return updated;
}

/**
 * Marks or unmarks a logged set as a calibration set (issue #912), the same
 * append-only supersede as `updateSetKind`.
 */
export async function updateSetCalibration(
  original: SetRow,
  calibration: boolean,
  database: JimDatabase = db,
): Promise<SetRow> {
  const updated: SetRow = {
    ...original,
    id: uuidv7(),
    calibration,
    supersedesId: original.id,
    deletedAt: null,
  };
  // Its PRs move to the new row, so the set keeps its 🎉.
  await writeSetAndRecheckPrs(updated, database);
  return updated;
}

/**
 * Also append-only: "deleting" a set inserts a superseding row carrying a
 * `deletedAt` tombstone, and its PRs go with it (issue #1041). Returns the tombstone so the delete can be undone
 * (issue #318) with `restoreSet`.
 */
export async function deleteSet(original: SetRow, database: JimDatabase = db): Promise<SetRow> {
  const tombstone: SetRow = {
    ...original,
    id: uuidv7(),
    supersedesId: original.id,
    deletedAt: new Date(),
  };
  await writeSetAndRecheckPrs(tombstone, database);
  return tombstone;
}

/**
 * Undoes a `deleteSet` (issue #318): one more superseding row, this time
 * clearing the tombstone, so the set comes back with its logged values.
 */
export async function restoreSet(tombstone: SetRow, database: JimDatabase = db): Promise<SetRow> {
  const restored: SetRow = {
    ...tombstone,
    id: uuidv7(),
    supersedesId: tombstone.id,
    deletedAt: null,
  };
  await writeSetAndRecheckPrs(restored, database);
  return restored;
}
