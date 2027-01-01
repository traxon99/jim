import {
  type ActiveWorkout,
  type PreviousSetsByKind,
  type SessionRow,
  type StickyNoteSource,
  arrangeWorkout,
  exercisesWithoutHistory,
  isVisiblePr,
  loadEarlierStickyNotes,
  loadPreviousSets,
  loadRoutineTargets,
  loadWorkoutRows,
  repsAtWeightExerciseIds,
} from "@jim/core";
import { META_TOPIC } from "../db";
import { useLive } from "../db/use-live";
import { useSettings } from "../settings";
import { workoutStore } from "./store";
import { useProgression } from "./use-progression";

/** Last time's sets and sticky notes for one exercise. */
export interface ExerciseHistory {
  previous: PreviousSetsByKind;
  stickyNotes: StickyNoteSource[];
}

export interface Workout extends Omit<ActiveWorkout, "session" | "settings" | "previous"> {
  history: ReadonlyMap<string, ExerciseHistory>;
  /** Sets that earned a PR, by set id. */
  recordIds: ReadonlySet<string>;
}

/** Everything the workout in progress shows; undefined until all of it is read. */
export function useWorkout(session: SessionRow): Workout | undefined {
  const progression = useProgression();
  const settings = useSettings();
  const logged = useLive(
    ["sessionExercises", "sets", "exercises"],
    (database) => loadWorkoutRows(workoutStore(database), session.id),
    session.id,
  );
  const records = useLive(["personalRecords"], (database) =>
    workoutStore(database).all("personalRecords"),
  );
  const routineExercises = useLive(
    ["routines", "routineExercises"],
    (database) => loadRoutineTargets(workoutStore(database), session.routineId),
    session.routineId ?? "",
  );
  const exerciseIds = [...new Set((logged?.items ?? []).map((item) => item.exerciseId))].sort();
  const history = useLive(
    [META_TOPIC],
    async (database) => {
      const store = workoutStore(database);
      const fresh = await exercisesWithoutHistory(store, exerciseIds, session.id);
      const entries = await Promise.all(
        exerciseIds.map(async (id): Promise<[string, ExerciseHistory]> => {
          const [previous, stickyNotes] = await Promise.all([
            loadPreviousSets(store, id, session.id),
            loadEarlierStickyNotes(store, id, session.id),
          ]);
          return [id, { previous, stickyNotes }];
        }),
      );
      return { entries: new Map(entries), fresh };
    },
    `${session.id}:${exerciseIds.join()}`,
  );

  if (!progression || !logged || !routineExercises) return undefined;

  const { exercises } = logged;
  const repsIds = repsAtWeightExerciseIds([...exercises.values()]);
  const recordIds = new Set(
    (records ?? []).flatMap((pr) =>
      pr.setId && !pr.deletedAt && isVisiblePr(pr, repsIds) ? [pr.setId] : [],
    ),
  );
  return {
    progression,
    exercises,
    // Adding an exercise re-reads this; the cards stay up while it does.
    history: history?.entries ?? new Map(),
    recordIds,
    ...arrangeWorkout({
      ...logged,
      routineExercises,
      dpr: progression.dpr,
      fresh: history?.fresh ?? new Set(),
      settings,
    }),
  };
}
