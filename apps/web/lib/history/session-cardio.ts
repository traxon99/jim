import type { ExerciseRow, SessionExerciseRow, SessionRow, SetRow } from "@/lib/db/schema";
import { toRecordSet } from "@/lib/workout/use-session-cardio-records";
import {
  CARDIO_RECORDS_SHOWN,
  type CardioKind,
  type CardioWorkoutSummary,
  type DistanceUnit,
  buildCardioRecordBook,
  cardioKindOf,
  deletedSessionExerciseIds,
  isCardioExercise,
  isWarmupExercise,
  resolveCurrentRows,
  summarizeCardioWorkout,
} from "@jim/core";

export interface SessionCardio {
  summary: CardioWorkoutSummary;
  /** Nothing was lifted, so the workout reads as its cardio. */
  only: boolean;
  /** Cardio records the workout beat. */
  records: number;
}

/**
 * Each workout's cardio for History's list and calendar (issue #1040), from
 * the rows the list already has. Records are derived like everywhere else,
 * by walking each exercise's sets in order once.
 */
export function buildSessionCardio(
  sessions: readonly Pick<SessionRow, "id" | "deletedAt">[],
  sessionExercises: readonly SessionExerciseRow[],
  exercises: readonly Pick<ExerciseRow, "id" | "name" | "slug" | "category" | "trackingType">[],
  sets: readonly SetRow[],
  unit: DistanceUnit,
): Map<string, SessionCardio> {
  const exerciseById = new Map(exercises.map((exercise) => [exercise.id, exercise]));
  const deleted = deletedSessionExerciseIds(sessions, sessionExercises);
  const itemById = new Map(
    sessionExercises.filter((item) => !deleted.has(item.id)).map((item) => [item.id, item]),
  );
  const setsByItem = new Map<string, SetRow[]>();
  for (const set of resolveCurrentRows(sets)) {
    if (set.deletedAt || !itemById.has(set.sessionExerciseId)) continue;
    const list = setsByItem.get(set.sessionExerciseId);
    if (list) list.push(set);
    else setsByItem.set(set.sessionExerciseId, [set]);
  }

  const groups = new Map<string, { kind: CardioKind; sets: SetRow[] }[]>();
  const lifted = new Set<string>();
  const byExercise = new Map<string, SetRow[]>();
  for (const [itemId, itemSets] of setsByItem) {
    const item = itemById.get(itemId);
    const exercise = item && exerciseById.get(item.exerciseId);
    if (!item || (exercise && isWarmupExercise(exercise))) continue;
    if (!exercise || !isCardioExercise(exercise)) {
      lifted.add(item.sessionId);
      continue;
    }
    const list = groups.get(item.sessionId) ?? [];
    list.push({ kind: cardioKindOf(exercise), sets: itemSets });
    groups.set(item.sessionId, list);
    byExercise.set(exercise.id, [...(byExercise.get(exercise.id) ?? []), ...itemSets]);
  }

  const records = new Map<string, number>();
  for (const [exerciseId, exerciseSets] of byExercise) {
    const exercise = exerciseById.get(exerciseId);
    if (!exercise) continue;
    const book = buildCardioRecordBook(
      exerciseSets.map(toRecordSet),
      cardioKindOf(exercise),
      unit,
      exercise.trackingType === "distance" || exercise.trackingType === "distance_time",
    );
    const beaten = new Map<string, Set<string>>();
    for (const set of exerciseSets) {
      const sessionId = itemById.get(set.sessionExerciseId)?.sessionId;
      if (!sessionId) continue;
      for (const id of book.bySet.get(set.id) ?? []) {
        beaten.set(sessionId, (beaten.get(sessionId) ?? new Set()).add(id));
      }
    }
    for (const [sessionId, ids] of beaten) {
      const shown = Math.min(ids.size, CARDIO_RECORDS_SHOWN);
      records.set(sessionId, (records.get(sessionId) ?? 0) + shown);
    }
  }

  const result = new Map<string, SessionCardio>();
  for (const [sessionId, sessionGroups] of groups) {
    const summary = summarizeCardioWorkout(sessionGroups, unit);
    if (!summary) continue;
    result.set(sessionId, {
      summary,
      only: !lifted.has(sessionId),
      records: records.get(sessionId) ?? 0,
    });
  }
  return result;
}
