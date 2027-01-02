import {
  type SetWindowPr,
  isShortRest,
  parseDprSuggestion,
  resolveCurrentRows,
  restStats,
  windowPrsFromRows,
} from "@jim/core";
import {
  type DbOrTx,
  exercises,
  gyms,
  partnerSets,
  personalRecords,
  sessionExercises,
  sessions,
  sets,
} from "@jim/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUser } from "../context.js";

class WorkoutNotFoundError extends Error {
  constructor(sessionId: string) {
    super(`No workout found with id ${sessionId}.`);
  }
}

async function loadWindowPrs(tx: DbOrTx, exerciseIds: readonly string[]) {
  if (exerciseIds.length === 0) return new Map();
  const historyExercises = await tx
    .select()
    .from(sessionExercises)
    .where(inArray(sessionExercises.exerciseId, [...new Set(exerciseIds)]));
  if (historyExercises.length === 0) return new Map();
  const [historySessions, historySets, exerciseRows, prRows] = await Promise.all([
    tx
      .select({ id: sessions.id, deletedAt: sessions.deletedAt })
      .from(sessions)
      .where(inArray(sessions.id, [...new Set(historyExercises.map((row) => row.sessionId))])),
    tx
      .select()
      .from(sets)
      .where(
        inArray(
          sets.sessionExerciseId,
          historyExercises.map((row) => row.id),
        ),
      ),
    tx
      .select({
        id: exercises.id,
        category: exercises.category,
        trackingType: exercises.trackingType,
      })
      .from(exercises)
      .where(inArray(exercises.id, [...new Set(exerciseIds)])),
    tx
      .select({
        setId: personalRecords.setId,
        kind: personalRecords.kind,
        exerciseId: personalRecords.exerciseId,
        deletedAt: personalRecords.deletedAt,
      })
      .from(personalRecords)
      .where(inArray(personalRecords.exerciseId, [...new Set(exerciseIds)])),
  ]);
  return windowPrsFromRows({
    sessions: historySessions,
    sessionExercises: historyExercises,
    sets: historySets,
    exercises: exerciseRows,
    // A set with a visible all-time PR is that PR, never also a window PR.
    personalRecords: prRows,
  });
}

/** A set's 30/60/90 day PR for the tool's output, or null. */
function windowPrOutput(pr: SetWindowPr | undefined) {
  if (!pr) return null;
  return {
    days: pr.days,
    kind: pr.kind,
    value: Math.round(pr.value * 10) / 10,
    allTimeBest: Math.round(pr.allTimeBest * 10) / 10,
    allTimeBestAt: pr.allTimeBestAt.toISOString(),
  };
}

export async function getWorkout(context: UserContext, sessionId: string) {
  return withUser(context, async (tx) => {
    const [session] = await tx.select().from(sessions).where(eq(sessions.id, sessionId));
    if (!session || session.deletedAt) throw new WorkoutNotFoundError(sessionId);
    const [gym] = session.gymId
      ? await tx.select().from(gyms).where(eq(gyms.id, session.gymId))
      : [];

    const exerciseRows = await tx
      .select()
      .from(sessionExercises)
      .where(and(eq(sessionExercises.sessionId, sessionId), isNull(sessionExercises.deletedAt)))
      .orderBy(sessionExercises.position);

    const exerciseIds = exerciseRows.map((row) => row.exerciseId);
    const exerciseNames = exerciseIds.length
      ? new Map(
          (await tx.select().from(exercises).where(inArray(exercises.id, exerciseIds))).map((e) => [
            e.id,
            e.name,
          ]),
        )
      : new Map<string, string>();

    const sessionExerciseIds = exerciseRows.map((row) => row.id);
    const setRows = sessionExerciseIds.length
      ? resolveCurrentRows(
          await tx.select().from(sets).where(inArray(sets.sessionExerciseId, sessionExerciseIds)),
        ).filter((set) => !set.deletedAt)
      : [];

    const setIds = setRows.map((set) => set.id);
    const prRows = setIds.length
      ? await tx
          .select()
          .from(personalRecords)
          .where(and(inArray(personalRecords.setId, setIds), isNull(personalRecords.deletedAt)))
      : [];
    const prKindsBySetId = new Map<string, string[]>();
    for (const pr of prRows) {
      if (!pr.setId) continue;
      const list = prKindsBySetId.get(pr.setId);
      if (list) list.push(pr.kind);
      else prKindsBySetId.set(pr.setId, [pr.kind]);
    }

    // 30/60/90 day PRs (issue #1038), from each lift's whole history, as the app shows them.
    const windowPrs = await loadWindowPrs(tx, exerciseIds);

    const setsBySessionExercise = new Map<string, typeof setRows>();
    for (const set of setRows) {
      const list = setsBySessionExercise.get(set.sessionExerciseId);
      if (list) list.push(set);
      else setsBySessionExercise.set(set.sessionExerciseId, [set]);
    }

    // Partner mode (issue #891): a training partner's sets, logged on the
    // user's phone beside their own. Never part of the user's own stats.
    const partnerRows = (
      await tx
        .select()
        .from(partnerSets)
        .where(and(eq(partnerSets.sessionId, sessionId), isNull(partnerSets.deletedAt)))
    ).sort((a, b) => a.setIndex - b.setIndex);
    const partnerName = session.partnerName ?? partnerRows[0]?.partnerName ?? null;
    const partner =
      partnerName === null
        ? null
        : {
            name: partnerName,
            exercises: exerciseRows
              .map((row) => ({
                sessionExerciseId: row.id,
                exerciseId: row.exerciseId,
                exerciseName: exerciseNames.get(row.exerciseId) ?? "Unknown exercise",
                sets: partnerRows
                  .filter((set) => set.sessionExerciseId === row.id)
                  .map((set) => ({
                    setIndex: set.setIndex,
                    weight: set.weight == null ? null : Number(set.weight),
                    reps: set.reps,
                    completedAt: set.completedAt.toISOString(),
                  })),
              }))
              .filter((entry) => entry.sets.length > 0),
          };

    return {
      id: session.id,
      name: session.name,
      routineId: session.routineId,
      startedAt: session.startedAt.toISOString(),
      endedAt: session.endedAt ? session.endedAt.toISOString() : null,
      notes: session.notes,
      bodyweight: session.bodyweight == null ? null : Number(session.bodyweight),
      // The pre-workout "how hard today?" pick (issue #235); null when not asked.
      intensity: session.intensity,
      // The pre-workout gym pick (issue #454); a deleted gym reads as none.
      gym: gym && !gym.deletedAt ? { id: gym.id, name: gym.name } : null,
      // Rest compliance across the session (issue #233).
      rest: restStats(setRows),
      // Who trained alongside and their sets (partner mode); null when nobody did.
      partner,
      exercises: exerciseRows.map((row) => ({
        sessionExerciseId: row.id,
        exerciseId: row.exerciseId,
        exerciseName: exerciseNames.get(row.exerciseId) ?? "Unknown exercise",
        notes: row.notes,
        // What PRP suggested when the rows were prefilled (issue #906); null
        // for a lift PRP didn't call and for workouts logged before it was kept.
        prpSuggestion: parseDprSuggestion(row.dprSuggestion),
        sets: (setsBySessionExercise.get(row.id) ?? [])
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
            rir: set.rir,
            restSeconds: set.restSeconds,
            restTargetSeconds: set.restTargetSeconds,
            shortRest: isShortRest(set.restSeconds, set.restTargetSeconds),
            workSeconds: set.workSeconds,
            splitSeconds: set.splitSeconds,
            // A calibration set PRP asked for (issue #912).
            calibration: set.calibration,
            completedAt: set.completedAt.toISOString(),
            prKinds: prKindsBySetId.get(set.id) ?? [],
            windowPr: windowPrOutput(windowPrs.get(set.id)),
          })),
      })),
    };
  });
}
