import type { StickyNoteSource } from "../sessions/exercise-extras";
import {
  type PreviousSet,
  type PreviousSetsByKind,
  findPreviousSessionExerciseId,
  splitPreviousSets,
} from "../sessions/previous-performance";
import { resolveCurrentRows } from "../sync/supersede";
import type { WorkoutStore } from "./store";

export const NO_PREVIOUS_SETS: PreviousSetsByKind = { warmups: [], working: [] };

/**
 * "Previous-session values shown inline on each row as the number to beat"
 * (STORIES.md S6) — finds the most recent session (other than the one in
 * progress) that trained this exercise, and splits its sets into warm-ups
 * and working sets so a row can show what happened at the same spot last
 * time.
 */
export async function loadPreviousSets(
  store: WorkoutStore,
  exerciseId: string,
  currentSessionId: string,
): Promise<PreviousSetsByKind> {
  const sessionExercises = (
    await store.where("sessionExercises", "exerciseId", [exerciseId])
  ).filter((se) => !se.deletedAt);
  if (sessionExercises.length === 0) return NO_PREVIOUS_SETS;

  const sessionIds = [...new Set(sessionExercises.map((se) => se.sessionId))];
  const sessions = await Promise.all(sessionIds.map((id) => store.get("sessions", id)));
  const sessionById = new Map(sessions.filter((s) => s != null).map((s) => [s.id, s]));

  const candidates = sessionExercises.flatMap((se) => {
    const session = sessionById.get(se.sessionId);
    if (!session || session.deletedAt) return [];
    return [{ id: se.id, sessionId: se.sessionId, startedAt: session.startedAt }];
  });

  const previousSessionExerciseId = findPreviousSessionExerciseId(candidates, currentSessionId);
  if (!previousSessionExerciseId) return NO_PREVIOUS_SETS;

  const rawSets = await store.where("sets", "sessionExerciseId", [previousSessionExerciseId]);

  const previousSets: PreviousSet[] = resolveCurrentRows(rawSets)
    .filter((set) => !set.deletedAt)
    .map((set) => ({
      setIndex: set.setIndex,
      kind: set.kind,
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      completedAt: set.completedAt,
    }));

  return splitPreviousSets(previousSets);
}

/**
 * Which of these exercises were never done before this workout (issue #992):
 * no earlier workout has a working set of one. A lift that was only skipped
 * last time has history, so it isn't one of them.
 */
export async function exercisesWithoutHistory(
  store: WorkoutStore,
  exerciseIds: readonly string[],
  currentSessionId: string,
): Promise<Set<string>> {
  const items = (await store.where("sessionExercises", "exerciseId", exerciseIds)).filter(
    (se) => !se.deletedAt && se.sessionId !== currentSessionId,
  );
  const sessionIds = [...new Set(items.map((se) => se.sessionId))];
  const sessions = await Promise.all(sessionIds.map((id) => store.get("sessions", id)));
  const liveSessionIds = new Set(sessions.flatMap((s) => (s && !s.deletedAt ? [s.id] : [])));
  const exerciseIdByItemId = new Map(
    items.filter((se) => liveSessionIds.has(se.sessionId)).map((se) => [se.id, se.exerciseId]),
  );
  const sets = await store.where("sets", "sessionExerciseId", [...exerciseIdByItemId.keys()]);

  const fresh = new Set(exerciseIds);
  for (const set of resolveCurrentRows(sets)) {
    if (set.deletedAt || set.kind === "warmup") continue;
    const exerciseId = exerciseIdByItemId.get(set.sessionExerciseId);
    if (exerciseId) fresh.delete(exerciseId);
  }
  return fresh;
}

/**
 * Every other workout's sticky note value for an exercise (issue #271), for
 * `resolveStickyNote` to pick the newest from. Deleted rows and cancelled
 * (deleted) workouts don't count.
 */
export async function loadEarlierStickyNotes(
  store: WorkoutStore,
  exerciseId: string,
  currentSessionId: string,
): Promise<StickyNoteSource[]> {
  const sessionExercises = (
    await store.where("sessionExercises", "exerciseId", [exerciseId])
  ).filter((se) => !se.deletedAt && se.sessionId !== currentSessionId && se.stickyNote != null);
  if (sessionExercises.length === 0) return [];

  const sessionIds = [...new Set(sessionExercises.map((se) => se.sessionId))];
  const sessions = await Promise.all(sessionIds.map((id) => store.get("sessions", id)));
  const sessionById = new Map(sessions.filter((s) => s != null).map((s) => [s.id, s]));

  return sessionExercises.flatMap((se) => {
    const session = sessionById.get(se.sessionId);
    if (!session || session.deletedAt) return [];
    return [{ stickyNote: se.stickyNote, startedAt: session.startedAt }];
  });
}
