import { countVisiblePrs, repsAtWeightExerciseIds } from "../sessions/personal-records";
import { summarizeSession } from "../sessions/session-summary";
import { resolveCurrentRows } from "../sync/supersede";
import { deriveUntitledSessionName } from "./session-display-name";
import type { SessionListEntry } from "./session-list";

interface ListSession {
  id: string;
  name: string | null;
  startedAt: Date;
  endedAt: Date | null;
  deletedAt: Date | null;
}

interface ListSessionExercise {
  id: string;
  sessionId: string;
  exerciseId: string;
  deletedAt: Date | null;
}

type ListExercise = Parameters<typeof repsAtWeightExerciseIds>[0][number] & {
  id: string;
  primaryMuscles: readonly string[];
};

type ListSet = Omit<Parameters<typeof summarizeSession>[0][number], "weight"> & {
  id: string;
  sessionExerciseId: string;
  /** Postgres numeric: a fixed-scale string ("185.00"). */
  weight: string | null;
  supersedesId: string | null;
  deletedAt: Date | null;
};

/**
 * Builds one `SessionListEntry` per finished session from the local store's raw
 * tables, mirroring the read pipeline used elsewhere (S4-S6): a live query
 * fetches raw rows once, then a pure function does the rest, so this stays
 * testable without rendering React.
 */
export function buildSessionListEntries(
  sessions: readonly ListSession[],
  sessionExercises: readonly ListSessionExercise[],
  exercises: readonly ListExercise[],
  sets: readonly ListSet[],
  personalRecords: Parameters<typeof countVisiblePrs>[0],
): SessionListEntry[] {
  const primaryMusclesByExerciseId = new Map(
    exercises.map((exercise) => [exercise.id, exercise.primaryMuscles]),
  );

  const repsExerciseIds = repsAtWeightExerciseIds(exercises);

  const sessionExerciseIdsBySession = new Map<string, string[]>();
  const primaryMusclesBySessionExerciseId = new Map<string, ListExercise["primaryMuscles"]>();
  for (const sessionExercise of sessionExercises) {
    if (sessionExercise.deletedAt) continue;
    const list = sessionExerciseIdsBySession.get(sessionExercise.sessionId);
    if (list) {
      list.push(sessionExercise.id);
    } else {
      sessionExerciseIdsBySession.set(sessionExercise.sessionId, [sessionExercise.id]);
    }
    primaryMusclesBySessionExerciseId.set(
      sessionExercise.id,
      primaryMusclesByExerciseId.get(sessionExercise.exerciseId) ?? [],
    );
  }

  const resolvedSets = resolveCurrentRows(sets).filter((set) => !set.deletedAt);
  const setsBySessionExercise = new Map<string, ListSet[]>();
  for (const set of resolvedSets) {
    const list = setsBySessionExercise.get(set.sessionExerciseId);
    if (list) {
      list.push(set);
    } else {
      setsBySessionExercise.set(set.sessionExerciseId, [set]);
    }
  }

  // A count of achieved PR *rows*, not distinct sets — one set can beat
  // several PR kinds at once (see set-actions.ts's detectAndRecordPrs),
  // and each counts. Mirrors SessionSummary's prCount (S6). Only kinds shown
  // outside the PR page count (e1RM, issue #389).
  return sessions
    .filter((session) => session.endedAt && !session.deletedAt)
    .map((session) => {
      const sessionExerciseIds = sessionExerciseIdsBySession.get(session.id) ?? [];
      const sessionSets = sessionExerciseIds.flatMap(
        (sessionExerciseId) => setsBySessionExercise.get(sessionExerciseId) ?? [],
      );
      const sessionSetIds = new Set(sessionSets.map((set) => set.id));
      const prCount = countVisiblePrs(personalRecords, sessionSetIds, repsExerciseIds);

      const summary = summarizeSession(
        sessionSets.map((set) => ({
          weight: set.weight == null ? null : Number(set.weight),
          reps: set.reps,
          kind: set.kind,
        })),
        session.startedAt,
        session.endedAt as Date,
        prCount,
      );

      const name =
        session.name ??
        deriveUntitledSessionName(
          session.startedAt,
          sessionSets.map((set) => ({
            primaryMuscles: primaryMusclesBySessionExerciseId.get(set.sessionExerciseId) ?? [],
          })),
        );

      return {
        id: session.id,
        name,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        totalVolume: summary.totalVolume,
        setCount: summary.setCount,
        prCount: summary.prCount,
      };
    });
}
