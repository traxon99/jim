import {
  type DraftExercise,
  type DraftSet,
  PAIN_MAX,
  PAIN_MIN,
  type SessionIntensity,
  dayKey,
  deletedSessionExerciseIds,
  draftFromWorkout,
  isCardioExercise,
  isPainLevel,
  isValidTimeZone,
  isWarmupExercise,
  planPainEdit,
  planWorkoutEdit,
  recomputePersonalRecords,
  resolveCurrentRows,
  tracksRepsAtWeight,
  uuidv7,
  workoutDraftProblem,
} from "@jim/core";
import {
  type DbOrTx,
  exercises,
  injuries,
  painCheckins,
  personalRecords,
  sessionExercises,
  sessions,
  sets,
  users,
} from "@jim/db";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { MCP_DEVICE_ID } from "./create-routine.js";
import { findRoutine } from "./find-routine.js";
import { findGym } from "./gyms.js";
import { type LogPastWorkoutSetInput, validateSetFields } from "./log-past-workout.js";
import { resolveExercise } from "./resolve-exercise.js";
import { queueEditedWorkoutForStrava } from "./strava.js";

type SetKind = DraftSet["kind"];

export interface EditWorkoutSetValues {
  weight?: number | null;
  reps?: number | null;
  rpe?: number | null;
  rir?: number | null;
  durationSeconds?: number | null;
  distance?: number | null;
  kind?: SetKind;
  /** Mark (or unmark) a calibration set (issue #912). */
  calibration?: boolean;
}

export interface EditWorkoutInput {
  sessionId: string;
  name?: string | null;
  notes?: string | null;
  /** A new start (ISO); every set moves with it, so day reports follow. */
  startedAt?: string;
  durationMinutes?: number;
  /** Gym name or id; null clears it. */
  gym?: string | null;
  /** Routine id or exact name; null clears it. */
  routineId?: string | null;
  intensity?: SessionIntensity | null;
  bodyweight?: number | null;
  /** The workout day's pain check-ins, by injury id or name. */
  pain?: { injury: string; level: number }[];
  sets?: {
    update?: ({ setId: string } & EditWorkoutSetValues)[];
    delete?: string[];
    add?: ({ sessionExerciseId: string } & EditWorkoutSetValues)[];
  };
  exercises?: {
    add?: { exercise: string; notes?: string; sets: EditWorkoutSetValues[] }[];
    replace?: { sessionExerciseId: string; exercise: string }[];
    update?: {
      sessionExerciseId: string;
      notes?: string | null;
      restSeconds?: number | null;
      tempo?: string | null;
      supersetGroup?: number | null;
    }[];
    remove?: string[];
    /** sessionExerciseIds in their new order; ones left out keep their place after these. */
    order?: string[];
  };
  dryRun?: boolean;
}

const VALUE_FIELDS = ["weight", "reps", "rpe", "rir", "durationSeconds", "distance"] as const;

function applyValues(target: DraftSet, values: EditWorkoutSetValues) {
  for (const field of VALUE_FIELDS) {
    const value = values[field];
    if (value !== undefined) target[field] = value;
  }
  if (values.kind) target.kind = values.kind;
  if (values.calibration !== undefined) target.calibration = values.calibration;
}

/** The fields a set entry sends, as log_past_workout checks them per tracking type. */
function checkedFields(values: EditWorkoutSetValues): LogPastWorkoutSetInput {
  const out: LogPastWorkoutSetInput = {};
  for (const field of VALUE_FIELDS) {
    const value = values[field];
    if (value != null) out[field] = value;
  }
  return out;
}

function blankSet(): DraftSet {
  return {
    setId: null,
    kind: "working",
    weight: null,
    reps: null,
    rpe: null,
    rir: null,
    durationSeconds: null,
    distance: null,
  };
}

async function userZone(tx: DbOrTx, userId: string): Promise<string> {
  const [user] = await tx
    .select({ timeZone: users.timeZone })
    .from(users)
    .where(eq(users.id, userId));
  return user?.timeZone && isValidTimeZone(user.timeZone) ? user.timeZone : "UTC";
}

async function findInjuryId(tx: DbOrTx, ref: string): Promise<string> {
  const rows = await tx.select().from(injuries).where(isNull(injuries.deletedAt));
  const trimmed = ref.trim();
  const byId = rows.find((row) => row.id === trimmed);
  if (byId) return byId.id;
  const wanted = trimmed.toLowerCase();
  const matches = rows.filter((row) => row.healedOn === null && row.area === wanted);
  if (matches.length === 1 && matches[0]) return matches[0].id;
  throw new Error(`No single open injury matches "${ref}". Pass its id from list_injuries.`);
}

/**
 * Edits a finished workout (issue #882), the same rows the phone's Edit
 * workout writes: the shared planner in @jim/core decides them, sets become
 * superseding rows or tombstones (ADR-003), the day's pain check-ins follow
 * the date, and every touched lift's stored PRs are re-checked from the
 * earliest change on. A workout still in progress is refused (ADR-007).
 */
export async function editWorkout(context: UserContext, input: EditWorkoutInput) {
  const result = await withUserWrite(context, input.dryRun ?? true, async (tx) => {
    const [session] = await tx.select().from(sessions).where(eq(sessions.id, input.sessionId));
    if (!session || session.deletedAt) {
      throw new Error(`No workout found with id ${input.sessionId}. Try list_workouts.`);
    }
    if (!session.endedAt) {
      throw new Error("That workout is still in progress on the phone. Edit it there instead.");
    }
    const itemRows = await tx
      .select()
      .from(sessionExercises)
      .where(eq(sessionExercises.sessionId, session.id));
    const setRows = itemRows.length
      ? await tx
          .select()
          .from(sets)
          .where(
            inArray(
              sets.sessionExerciseId,
              itemRows.map((row) => row.id),
            ),
          )
      : [];

    const draft = draftFromWorkout(session, itemRows, setRows);
    const exerciseInfo = new Map<string, { name: string; trackingType: string }>();
    const remember = (row: { id: string; name: string; trackingType: string }) =>
      exerciseInfo.set(row.id, { name: row.name, trackingType: row.trackingType });
    if (draft.exercises.length) {
      for (const row of await tx
        .select()
        .from(exercises)
        .where(
          inArray(
            exercises.id,
            draft.exercises.map((item) => item.exerciseId),
          ),
        )) {
        remember(row);
      }
    }
    const nameOf = (exerciseId: string) => exerciseInfo.get(exerciseId)?.name ?? "Exercise";

    // Workout-time details.
    if (input.name !== undefined) draft.name = input.name?.trim() || null;
    if (input.notes !== undefined) draft.notes = input.notes?.trim() || null;
    const durationMs = draft.endedAt.getTime() - draft.startedAt.getTime();
    if (input.startedAt !== undefined) {
      draft.startedAt = new Date(input.startedAt);
      if (Number.isNaN(draft.startedAt.getTime())) {
        throw new Error(`Invalid startedAt: ${input.startedAt}`);
      }
    }
    draft.endedAt = new Date(
      draft.startedAt.getTime() +
        (input.durationMinutes !== undefined ? input.durationMinutes * 60_000 : durationMs),
    );
    if (input.gym !== undefined) draft.gymId = input.gym ? (await findGym(tx, input.gym)).id : null;
    if (input.routineId !== undefined) {
      draft.routineId = input.routineId ? (await findRoutine(tx, input.routineId)).id : null;
    }
    if (input.intensity !== undefined) draft.intensity = input.intensity;
    if (input.bodyweight !== undefined) draft.bodyweight = input.bodyweight;

    // Exercises.
    const byItem = (id: string, what: string): DraftExercise => {
      const found = draft.exercises.find((item) => item.sessionExerciseId === id);
      if (!found) throw new Error(`${what}: no exercise ${id} in this workout. Try get_workout.`);
      return found;
    };
    for (const change of input.exercises?.replace ?? []) {
      const target = byItem(change.sessionExerciseId, "replace");
      const exercise = await resolveExercise(tx, context.userId, change.exercise);
      remember(exercise);
      target.exerciseId = exercise.id;
    }
    for (const change of input.exercises?.update ?? []) {
      const target = byItem(change.sessionExerciseId, "update");
      if (change.notes !== undefined) target.notes = change.notes?.trim() || null;
      if (change.restSeconds !== undefined) target.restSeconds = change.restSeconds;
      if (change.tempo !== undefined) target.tempo = change.tempo;
      if (change.supersetGroup !== undefined) target.supersetGroup = change.supersetGroup;
    }
    for (const id of input.exercises?.remove ?? []) {
      byItem(id, "remove");
      draft.exercises = draft.exercises.filter((item) => item.sessionExerciseId !== id);
    }
    if (input.exercises?.order) {
      const order = input.exercises.order;
      for (const id of order) byItem(id, "order");
      const rank = (item: DraftExercise) => {
        const index = order.indexOf(item.sessionExerciseId ?? "");
        return index === -1 ? order.length : index;
      };
      draft.exercises = draft.exercises
        .map((item, index) => ({ item, index }))
        .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
        .map(({ item }) => item);
    }

    // Sets.
    const findSet = (setId: string) => {
      for (const item of draft.exercises) {
        const found = item.sets.find((set) => set.setId === setId);
        if (found) return { item, set: found };
      }
      throw new Error(`No current set ${setId} in this workout. Try get_workout.`);
    };
    for (const change of input.sets?.update ?? []) {
      const { item, set } = findSet(change.setId);
      const info = exerciseInfo.get(item.exerciseId);
      if (info) validateSetFields(info, [checkedFields(change)]);
      applyValues(set, change);
    }
    for (const setId of input.sets?.delete ?? []) {
      const { item, set } = findSet(setId);
      item.sets = item.sets.filter((candidate) => candidate !== set);
    }
    for (const change of input.sets?.add ?? []) {
      const item = byItem(change.sessionExerciseId, "add set");
      const info = exerciseInfo.get(item.exerciseId);
      if (info) validateSetFields(info, [checkedFields(change)]);
      const added = blankSet();
      applyValues(added, change);
      item.sets.push(added);
    }
    for (const change of input.exercises?.add ?? []) {
      const exercise = await resolveExercise(tx, context.userId, change.exercise);
      remember(exercise);
      validateSetFields(exercise, change.sets.map(checkedFields));
      draft.exercises.push({
        sessionExerciseId: null,
        exerciseId: exercise.id,
        notes: change.notes?.trim() || null,
        restSeconds: null,
        tempo: null,
        supersetGroup: null,
        sets: change.sets.map((values) => {
          const added = blankSet();
          applyValues(added, values);
          return added;
        }),
      });
    }

    const [active] = await tx
      .select({ startedAt: sessions.startedAt })
      .from(sessions)
      .where(
        and(isNull(sessions.endedAt), isNull(sessions.deletedAt), ne(sessions.id, session.id)),
      );
    const now = new Date();
    const problem = workoutDraftProblem(draft, session, setRows, {
      now,
      activeStartedAt: active?.startedAt ?? null,
    });
    if (problem) throw new Error(problem);

    const plan = planWorkoutEdit({
      session,
      sessionExercises: itemRows,
      sets: setRows,
      draft,
      now,
      newId: uuidv7,
    });

    const stamp = { updatedAt: now, deviceId: MCP_DEVICE_ID, serverSeq: sql`nextval('sync_seq')` };
    if (plan.session) {
      await tx
        .update(sessions)
        .set({
          name: plan.session.name,
          notes: plan.session.notes,
          startedAt: plan.session.startedAt,
          endedAt: plan.session.endedAt,
          routineId: plan.session.routineId,
          gymId: plan.session.gymId,
          intensity: plan.session.intensity,
          bodyweight: plan.session.bodyweight,
          ...stamp,
        })
        .where(eq(sessions.id, session.id));
    }
    const existingItemIds = new Set(itemRows.map((row) => row.id));
    for (const item of plan.sessionExercises) {
      if (existingItemIds.has(item.id)) {
        await tx
          .update(sessionExercises)
          .set({
            exerciseId: item.exerciseId,
            position: item.position,
            supersetGroup: item.supersetGroup,
            notes: item.notes,
            restSeconds: item.restSeconds,
            tempo: item.tempo ?? null,
            deletedAt: item.deletedAt,
            ...stamp,
          })
          .where(eq(sessionExercises.id, item.id));
      } else {
        await tx.insert(sessionExercises).values({
          id: item.id,
          userId: context.userId,
          sessionId: session.id,
          exerciseId: item.exerciseId,
          position: item.position,
          supersetGroup: item.supersetGroup,
          notes: item.notes,
          restSeconds: item.restSeconds,
          tempo: item.tempo ?? null,
          updatedAt: now,
          deviceId: MCP_DEVICE_ID,
        });
      }
    }
    // Sets are only ever inserted (ADR-003): an edit or delete is a new row.
    for (const row of plan.sets) {
      const { serverSeq: _seq, ...values } = row;
      await tx.insert(sets).values({ ...values, userId: context.userId });
    }

    // Pain check-ins follow the workout's day.
    const zone = await userZone(tx, context.userId);
    const fromDay = dayKey(session.startedAt, zone);
    const toDay = dayKey(draft.startedAt, zone);
    const levels = new Map<string, number>();
    for (const entry of input.pain ?? []) {
      if (!isPainLevel(entry.level)) {
        throw new Error(`Pain level is a whole number from ${PAIN_MIN} to ${PAIN_MAX}.`);
      }
      levels.set(await findInjuryId(tx, entry.injury), entry.level);
    }
    const dayRows = await tx
      .select()
      .from(painCheckins)
      .where(inArray(painCheckins.day, [...new Set([fromDay, toDay])]));
    const painPlan = planPainEdit(dayRows, fromDay, toDay, levels, now);
    for (const row of painPlan.write) {
      await tx
        .update(painCheckins)
        .set({ day: row.day, painLevel: row.painLevel, deletedAt: row.deletedAt, ...stamp })
        .where(eq(painCheckins.id, row.id));
    }
    for (const created of painPlan.create) {
      await tx.insert(painCheckins).values({
        id: uuidv7(),
        userId: context.userId,
        injuryId: created.injuryId,
        day: created.day,
        painLevel: created.painLevel,
        updatedAt: now,
        deviceId: MCP_DEVICE_ID,
      });
    }

    const prs = { gained: [] as string[], lost: [] as string[] };
    if (plan.affectedFrom) {
      for (const exerciseId of plan.affectedExerciseIds) {
        const changes = await recheckPrs(tx, context.userId, exerciseId, plan.affectedFrom, now);
        for (const kind of changes.gained) prs.gained.push(`${nameOf(exerciseId)} ${kind}`);
        for (const kind of changes.lost) prs.lost.push(`${nameOf(exerciseId)} ${kind}`);
      }
    }

    const changed =
      plan.session != null ||
      plan.sessionExercises.length > 0 ||
      plan.sets.length > 0 ||
      painPlan.write.length > 0 ||
      painPlan.create.length > 0;
    // Strava's copy is re-sent when the workout changed (name and description only).
    if (changed && !plan.session) {
      await tx.update(sessions).set(stamp).where(eq(sessions.id, session.id));
    }

    return {
      id: session.id,
      changed,
      name: draft.name,
      startedAt: draft.startedAt.toISOString(),
      endedAt: draft.endedAt.toISOString(),
      setsWritten: plan.sets.filter((row) => !row.deletedAt).length,
      setsRemoved: plan.sets.filter((row) => row.deletedAt).length,
      exercises: draft.exercises.map((item, position) => ({
        sessionExerciseId:
          item.sessionExerciseId ?? plan.addedSessionExerciseIds.get(position) ?? null,
        exerciseName: nameOf(item.exerciseId),
        sets: item.sets.length,
      })),
      prs,
      painDay: toDay,
    };
  });
  if (!result.dryRun && result.changed) await queueEditedWorkoutForStrava(context, result.id);
  return result;
}

/** Re-checks one lift's stored PRs from `from` on; the kinds gained and lost. */
async function recheckPrs(
  tx: DbOrTx,
  userId: string,
  exerciseId: string,
  from: Date,
  now: Date,
): Promise<{ gained: string[]; lost: string[] }> {
  const [exercise] = await tx.select().from(exercises).where(eq(exercises.id, exerciseId));
  const eligible = !(exercise && (isWarmupExercise(exercise) || isCardioExercise(exercise)));
  const items = await tx
    .select({
      id: sessionExercises.id,
      sessionId: sessionExercises.sessionId,
      deletedAt: sessionExercises.deletedAt,
    })
    .from(sessionExercises)
    .where(eq(sessionExercises.exerciseId, exerciseId));
  const sessionRows = items.length
    ? await tx
        .select({ id: sessions.id, deletedAt: sessions.deletedAt })
        .from(sessions)
        .where(inArray(sessions.id, [...new Set(items.map((item) => item.sessionId))]))
    : [];
  const deleted = deletedSessionExerciseIds(sessionRows, items);
  const liveIds = items.map((item) => item.id).filter((id) => !deleted.has(id));
  const rawSets = liveIds.length
    ? await tx.select().from(sets).where(inArray(sets.sessionExerciseId, liveIds))
    : [];
  const history = resolveCurrentRows(rawSets)
    .filter((set) => !set.deletedAt && set.kind !== "warmup")
    .map((set) => ({
      id: set.id,
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      completedAt: set.completedAt,
    }));
  const existing = await tx
    .select()
    .from(personalRecords)
    .where(and(eq(personalRecords.exerciseId, exerciseId), isNull(personalRecords.deletedAt)));
  const changes = recomputePersonalRecords({
    history,
    existing,
    from,
    repsAtWeight: tracksRepsAtWeight(exercise?.trackingType),
    eligible,
  });
  for (const pr of changes.retire) {
    await tx
      .update(personalRecords)
      .set({
        deletedAt: now,
        updatedAt: now,
        deviceId: MCP_DEVICE_ID,
        serverSeq: sql`nextval('sync_seq')`,
      })
      .where(eq(personalRecords.id, pr.id));
  }
  for (const added of changes.add) {
    await tx.insert(personalRecords).values({
      id: uuidv7(),
      userId,
      exerciseId,
      kind: added.candidate.kind,
      value: String(added.candidate.value),
      setId: added.setId,
      achievedAt: added.achievedAt,
      updatedAt: now,
      deviceId: MCP_DEVICE_ID,
    });
  }
  // A PR that just moved to its edited set is neither gained nor lost.
  const lost = changes.retire.map((pr) => pr.kind);
  const gained = changes.add.map((pr) => pr.candidate.kind as string);
  for (const kind of [...lost]) {
    const index = gained.indexOf(kind);
    if (index !== -1) {
      gained.splice(index, 1);
      lost.splice(lost.indexOf(kind), 1);
    }
  }
  return { gained, lost };
}
