import { mutate } from "@/lib/db/mutate";
import {
  type JimDatabase,
  type PainCheckinRow,
  type PersonalRecordRow,
  type SessionRow,
  db,
} from "@/lib/db/schema";
import { getDeviceId } from "@/lib/sync/engine";
import {
  type WorkoutDraft,
  dayKey,
  deletedSessionExerciseIds,
  draftFromWorkout,
  isCardioExercise,
  isWarmupExercise,
  planPainEdit,
  planWorkoutEdit,
  recomputePersonalRecords,
  resolveCurrentRows,
  tracksRepsAtWeight,
  undoDraftFor,
  uuidv7,
  workoutDraftProblem,
} from "@jim/core";

/**
 * Editing a finished workout (issue #882), on the phone. The rules live in
 * `@jim/core` (`planWorkoutEdit`, `recomputePersonalRecords`, `planPainEdit`)
 * so the MCP's `edit_workout` writes exactly the same rows.
 */

/** A draft the user can't save, in words for the user. */
export class WorkoutEditError extends Error {}

/** The pain levels the workout's day had, by injury, alongside the draft. */
export type PainLevels = ReadonlyMap<string, number>;

export interface LoadedWorkout {
  session: SessionRow;
  draft: WorkoutDraft;
  /** The day's pain check-ins, by injury. */
  pain: Map<string, number>;
}

async function workoutRows(sessionId: string, database: JimDatabase) {
  const session = await database.sessions.get(sessionId);
  if (!session || session.deletedAt) throw new WorkoutEditError("Workout not found.");
  const sessionExercises = await database.sessionExercises
    .where("sessionId")
    .equals(sessionId)
    .toArray();
  const sets = sessionExercises.length
    ? await database.sets
        .where("sessionExerciseId")
        .anyOf(sessionExercises.map((item) => item.id))
        .toArray()
    : [];
  return { session, sessionExercises, sets };
}

/** The workout as it stands, ready to edit. */
export async function loadWorkoutForEdit(
  sessionId: string,
  database: JimDatabase = db,
): Promise<LoadedWorkout> {
  const { session, sessionExercises, sets } = await workoutRows(sessionId, database);
  const day = dayKey(session.startedAt);
  const pain = new Map<string, number>();
  for (const row of await database.painCheckins.where("day").equals(day).toArray()) {
    if (!row.deletedAt) pain.set(row.injuryId, row.painLevel);
  }
  return { session, draft: draftFromWorkout(session, sessionExercises, sets), pain };
}

export interface SaveWorkoutEditResult {
  /** Saving this draft (with `undoPain`) puts the workout back as it was. */
  undo: WorkoutDraft;
  undoPain: Map<string, number>;
  /** Whether anything was written at all. */
  changed: boolean;
}

/**
 * Writes the draft: the session and its exercises (last write wins), sets as
 * superseding rows or tombstones (ADR-003), the day's pain check-ins, and the
 * PRs of every lift the edit touched, re-checked from the earliest change on.
 * One Dexie transaction, so a half-saved edit can't exist; sync picks the
 * outbox up as usual.
 */
export async function saveWorkoutEdit(
  sessionId: string,
  draft: WorkoutDraft,
  pain: PainLevels,
  database: JimDatabase = db,
  now = new Date(),
): Promise<SaveWorkoutEditResult> {
  const deviceId = await getDeviceId(database);
  const tables = [
    database.sessions,
    database.sessionExercises,
    database.sets,
    database.personalRecords,
    database.painCheckins,
    database.exercises,
    database.outbox,
  ];
  return database.transaction("rw", tables, async () => {
    const { session, sessionExercises, sets } = await workoutRows(sessionId, database);
    if (!session.endedAt) {
      throw new WorkoutEditError("A workout in progress is edited on the Lift tab.");
    }
    const active = (await database.sessions.toArray()).find(
      (row) => !row.deletedAt && !row.endedAt && row.id !== sessionId,
    );
    const problem = workoutDraftProblem(draft, session, sets, {
      now,
      activeStartedAt: active?.startedAt ?? null,
    });
    if (problem) throw new WorkoutEditError(problem);

    const before = draftFromWorkout(session, sessionExercises, sets);
    const plan = planWorkoutEdit({
      session,
      sessionExercises,
      sets,
      draft,
      now,
      newId: uuidv7,
    });

    if (plan.session) {
      await mutate("sessions", { ...plan.session, updatedAt: now, deviceId }, database);
    }
    for (const item of plan.sessionExercises) {
      await mutate("sessionExercises", { ...item, updatedAt: now, deviceId }, database);
    }
    for (const set of plan.sets) await mutate("sets", set, database);

    // Pain check-ins follow the workout's day.
    const fromDay = dayKey(session.startedAt);
    const toDay = dayKey(draft.startedAt);
    const dayRows = await database.painCheckins.where("day").anyOf([fromDay, toDay]).toArray();
    const undoPain = new Map<string, number>();
    for (const row of dayRows) {
      if (!row.deletedAt && row.day === fromDay) undoPain.set(row.injuryId, row.painLevel);
    }
    const painPlan = planPainEdit(dayRows, fromDay, toDay, pain, now);
    for (const row of painPlan.write) {
      await mutate("painCheckins", { ...row, updatedAt: now, deviceId }, database);
    }
    for (const created of painPlan.create) {
      const row: PainCheckinRow = {
        id: uuidv7(),
        userId: session.userId,
        injuryId: created.injuryId,
        day: created.day,
        painLevel: created.painLevel,
        createdAt: now,
        updatedAt: now,
        deviceId,
        deletedAt: null,
        serverSeq: 0,
      };
      await mutate("painCheckins", row, database);
    }

    if (plan.affectedFrom) {
      for (const exerciseId of plan.affectedExerciseIds) {
        await recheckPrs(database, exerciseId, plan.affectedFrom, deviceId, now);
      }
    }

    const changed =
      plan.session != null ||
      plan.sessionExercises.length > 0 ||
      plan.sets.length > 0 ||
      painPlan.write.length > 0 ||
      painPlan.create.length > 0;
    // The session row rides along with any edit, so sync can re-send a
    // workout already on Strava (issue #882).
    if (changed && !plan.session) {
      await mutate("sessions", { ...session, updatedAt: now, deviceId }, database);
    }
    return { undo: undoDraftFor(before, plan), undoPain, changed };
  });
}

/** Re-checks one exercise's stored PRs from `from` on (issue #882). */
async function recheckPrs(
  database: JimDatabase,
  exerciseId: string,
  from: Date,
  deviceId: string,
  now: Date,
): Promise<void> {
  const exercise = await database.exercises.get(exerciseId);
  const eligible = !(exercise && (isWarmupExercise(exercise) || isCardioExercise(exercise)));
  const items = await database.sessionExercises.where("exerciseId").equals(exerciseId).toArray();
  const sessions = (
    await database.sessions.bulkGet([...new Set(items.map((item) => item.sessionId))])
  ).filter((row) => row != null);
  const deleted = deletedSessionExerciseIds(sessions, items);
  const liveIds = items.map((item) => item.id).filter((id) => !deleted.has(id));
  const rawSets = liveIds.length
    ? await database.sets.where("sessionExerciseId").anyOf(liveIds).toArray()
    : [];
  const history = resolveCurrentRows(rawSets)
    .filter((set) => !set.deletedAt && set.kind !== "warmup")
    .map((set) => ({
      id: set.id,
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      completedAt: set.completedAt,
    }));
  const existing = (
    await database.personalRecords.where("exerciseId").equals(exerciseId).toArray()
  ).filter((row) => !row.deletedAt);
  const changes = recomputePersonalRecords({
    history,
    existing,
    from,
    repsAtWeight: tracksRepsAtWeight(exercise?.trackingType),
    eligible,
  });
  for (const pr of changes.retire) {
    await mutate("personalRecords", { ...pr, deletedAt: now, updatedAt: now, deviceId }, database);
  }
  const userId = sessions[0]?.userId;
  if (!userId) return;
  for (const added of changes.add) {
    const record: PersonalRecordRow = {
      id: uuidv7(),
      userId,
      exerciseId,
      kind: added.candidate.kind,
      value: String(added.candidate.value),
      setId: added.setId,
      achievedAt: added.achievedAt,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    };
    await mutate("personalRecords", record, database);
  }
}
