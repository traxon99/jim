"use client";

import { db } from "@/lib/db/schema";
import { predictedOneRepMaxByExercise } from "@/lib/history/predicted-by-exercise";
import { useToday } from "@/lib/pwa/use-today";
import {
  type ProgramProgress,
  countVisiblePrs,
  exerciseDisplayName,
  repsAtWeightExerciseIds,
  resolveCurrentRows,
  summarizeProgramProgress,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { buildProgramProgressSets } from "./progress-data";

export interface ProgramProgressData {
  progress: ProgramProgress;
  prCount: number;
  names: Map<string, string>;
  predictions: ReturnType<typeof predictedOneRepMaxByExercise>;
}

/**
 * The workouts done in a program (issue #414): how many, their sets, volume
 * and PRs, and each exercise's estimated 1RM from its first workout in the
 * program to its latest. `undefined` while it loads.
 */
export function useProgramProgress(
  routineIds: readonly string[],
  since: Date | null,
): ProgramProgressData | undefined {
  // Primitive deps, since callers pass a fresh array and Date each render.
  const routineKey = routineIds.join(",");
  const sinceTime = since?.getTime() ?? null;
  const todayTime = useToday().getTime();

  return useLiveQuery(async () => {
    const [sessions, sessionExercises, exercises, sets, prs] = await Promise.all([
      db.sessions.toArray(),
      db.sessionExercises.toArray(),
      db.exercises.toArray(),
      db.sets.toArray(),
      db.personalRecords.toArray(),
    ]);
    const progress = summarizeProgramProgress({
      routineIds: routineKey ? routineKey.split(",") : [],
      since: sinceTime === null ? null : new Date(sinceTime),
      sessions,
      sets: buildProgramProgressSets(sessions, sessionExercises, exercises, sets),
    });

    const counted = new Set(progress.sessionIds);
    const sessionExerciseIds = new Set(
      sessionExercises
        .filter((row) => !row.deletedAt && counted.has(row.sessionId))
        .map((row) => row.id),
    );
    const setIds = new Set(
      resolveCurrentRows(sets)
        .filter((set) => !set.deletedAt && sessionExerciseIds.has(set.sessionExerciseId))
        .map((set) => set.id),
    );

    return {
      progress,
      prCount: countVisiblePrs(prs, setIds, repsAtWeightExerciseIds(exercises)),
      names: new Map(exercises.map((exercise) => [exercise.id, exerciseDisplayName(exercise)])),
      // Each lift's predicted 1RM today, from its whole history (issue #713).
      predictions: predictedOneRepMaxByExercise(
        sessions,
        sessionExercises,
        sets,
        new Date(todayTime),
      ),
    };
  }, [routineKey, sinceTime, todayTime]);
}
