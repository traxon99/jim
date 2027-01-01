import { deletedSessionExerciseIds } from "../history/deleted-sessions";
import {
  type PrCandidate,
  computePriorBests,
  detectPersonalRecords,
  tracksRepsAtWeight,
} from "../sessions/personal-records";
import { restTakenSeconds } from "../sessions/rest-compliance";
import { type SetValuesToCheck, setValuesProblem } from "../sessions/set-limits";
import { resolveCurrentRows } from "../sync/supersede";
import { uuidv7 } from "../uuid";
import { isCardioExercise, isWarmupExercise } from "../warmups/category";
import type { PersonalRecordRow, SetRow } from "./rows";
import type { WorkoutStore } from "./store";

async function historicalWeightReps(
  store: WorkoutStore,
  exerciseId: string,
  excludeSetId?: string,
): Promise<{ weight: number | null; reps: number | null }[]> {
  const sessionExercises = await store.where("sessionExercises", "exerciseId", [exerciseId]);
  // A deleted workout's sets aren't history to beat (issue #200).
  const sessionIds = [...new Set(sessionExercises.map((se) => se.sessionId))];
  const sessions = await Promise.all(sessionIds.map((id) => store.get("sessions", id)));
  const deleted = deletedSessionExerciseIds(
    sessions.filter((session) => session != null),
    sessionExercises,
  );
  const sessionExerciseIds = sessionExercises.map((se) => se.id).filter((id) => !deleted.has(id));
  if (sessionExerciseIds.length === 0) return [];

  const rawSets = await store.where("sets", "sessionExerciseId", sessionExerciseIds);
  return resolveCurrentRows(rawSets)
    .filter((set) => !set.deletedAt && set.kind !== "warmup" && set.id !== excludeSetId)
    .map((set) => ({ weight: set.weight == null ? null : Number(set.weight), reps: set.reps }));
}

async function detectAndRecordPrs(
  store: WorkoutStore,
  userId: string,
  exerciseId: string,
  set: SetRow,
  repsAtWeight: boolean,
  deviceId: string,
  now: Date,
): Promise<PrCandidate[]> {
  const history = await historicalWeightReps(store, exerciseId, set.id);
  const prior = computePriorBests(history);
  const candidate = { weight: set.weight == null ? null : Number(set.weight), reps: set.reps };
  const prs = detectPersonalRecords(candidate, prior, { repsAtWeight });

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
    await store.put("personalRecords", record);
  }

  return prs;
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
  store: WorkoutStore,
  sessionExerciseId: string,
  exerciseIsWarmup: boolean,
  now: Date,
): Promise<RestBefore> {
  if (exerciseIsWarmup) return NO_REST;
  const sessionExercise = await store.get("sessionExercises", sessionExerciseId);
  if (!sessionExercise) return NO_REST;
  const siblings = (
    await store.where("sessionExercises", "sessionId", [sessionExercise.sessionId])
  ).filter((se) => !se.deletedAt);
  const rawSets = await store.where(
    "sets",
    "sessionExerciseId",
    siblings.map((se) => se.id),
  );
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
  const previousExercise = await store.get("exercises", previousExerciseId);
  if (previousExercise && isWarmupExercise(previousExercise)) return NO_REST;

  const session = await store.get("sessions", sessionExercise.sessionId);
  const routineItem = session?.routineId
    ? (await store.where("routineExercises", "routineId", [session.routineId])).find(
        (item) => !item.deletedAt && item.exerciseId === previousExerciseId,
      )
    : undefined;
  const settings = await store.settings();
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
  /** The set's id, when it was logged outside the app and has one already. */
  id?: string;
  /** When it was done, if not now: a set logged from the Lock Screen is saved later. */
  completedAt?: Date;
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
  /** How long the set took, from the working set timer (issue #634). */
  workSeconds?: number | null;
  /** The calibration set PRP asked for, or one the lifter marked (issue #912). */
  calibration?: boolean;
}

export interface CompleteSetResult {
  set: SetRow;
  prs: PrCandidate[];
}

/**
 * Logs a brand-new set and checks it against this exercise's history for a
 * PR, live (STORIES.md S6). Warm-ups are tracked for frequency, not
 * progress (issue #59), so they never produce PRs — nor do warm-up sets of
 * a working exercise (issue #352), nor cardio (issue #423).
 */
export async function completeSet(
  store: WorkoutStore,
  input: CompleteSetInput,
): Promise<CompleteSetResult> {
  assertSetValuesFit(input);
  const deviceId = await store.deviceId();
  const now = input.completedAt ?? new Date();
  const exercise = await store.get("exercises", input.exerciseId);
  const exerciseIsWarmup = exercise != null && isWarmupExercise(exercise);
  const rest = await restBeforeNewSet(store, input.sessionExerciseId, exerciseIsWarmup, now);

  const set: SetRow = {
    id: input.id ?? uuidv7(),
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
    calibration: input.calibration === true,
    completedAt: now,
    supersedesId: null,
    deletedAt: null,
    serverSeq: 0,
  };
  await store.put("sets", set);

  // Cardio's records (longest distance/time, fastest pace) are computed
  // from set history where they're shown (issue #423), not stored as PRs.
  const exerciseIsCardio = exercise != null && isCardioExercise(exercise);
  if (exerciseIsWarmup || exerciseIsCardio || set.kind === "warmup") return { set, prs: [] };

  const prs = await detectAndRecordPrs(
    store,
    input.userId,
    input.exerciseId,
    set,
    tracksRepsAtWeight(exercise?.trackingType),
    deviceId,
    now,
  );
  return { set, prs };
}

export interface EditSetInput {
  original: SetRow;
  weight: number | null;
  reps: number | null;
  kind: SetRow["kind"];
  rpe?: number | null;
}

/** ADR-003: sets are append-only — an edit inserts a new row carrying `supersedesId` rather than UPDATEing. */
export async function editSet(store: WorkoutStore, input: EditSetInput): Promise<SetRow> {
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
  await store.put("sets", updated);
  return updated;
}

/**
 * Quick set-type change (issue #161: tapping the set number opens a menu of
 * set types) — same append-only supersede as `editSet`, but touches nothing
 * else about the set.
 */
export async function updateSetKind(
  store: WorkoutStore,
  original: SetRow,
  kind: SetRow["kind"],
): Promise<SetRow> {
  const updated: SetRow = {
    ...original,
    id: uuidv7(),
    kind,
    supersedesId: original.id,
    deletedAt: null,
  };
  await store.put("sets", updated);
  return updated;
}

/**
 * Marks or unmarks a logged set as a calibration set (issue #912), the same
 * append-only supersede as `updateSetKind`.
 */
export async function updateSetCalibration(
  store: WorkoutStore,
  original: SetRow,
  calibration: boolean,
): Promise<SetRow> {
  const updated: SetRow = {
    ...original,
    id: uuidv7(),
    calibration,
    supersedesId: original.id,
    deletedAt: null,
  };
  await store.put("sets", updated);
  return updated;
}

/**
 * Also append-only: "deleting" a set inserts a superseding row carrying a
 * `deletedAt` tombstone. Returns the tombstone so the delete can be undone
 * (issue #318) with `restoreSet`.
 */
export async function deleteSet(store: WorkoutStore, original: SetRow): Promise<SetRow> {
  const tombstone: SetRow = {
    ...original,
    id: uuidv7(),
    supersedesId: original.id,
    deletedAt: new Date(),
  };
  await store.put("sets", tombstone);
  return tombstone;
}

/**
 * Undoes a `deleteSet` (issue #318): one more superseding row, this time
 * clearing the tombstone, so the set comes back with its logged values.
 */
export async function restoreSet(store: WorkoutStore, tombstone: SetRow): Promise<SetRow> {
  const restored: SetRow = {
    ...tombstone,
    id: uuidv7(),
    supersedesId: tombstone.id,
    deletedAt: null,
  };
  await store.put("sets", restored);
  return restored;
}
