import type { PreviousSetsByKind } from "../sessions/previous-performance";
import { resolveCurrentRows } from "../sync/supersede";
import { isWarmupExercise } from "../warmups/category";
import { partitionWarmups } from "../warmups/session-plan";
import type { Progression } from "./exercise-plan";
import { type ExerciseProgress, workoutProgress, workoutTargets } from "./outline";
import { loadPreviousSets } from "./previous-sets";
import type {
  AccountSettings,
  ExerciseRow,
  RoutineExerciseRow,
  SessionExerciseRow,
  SessionRow,
  SetRow,
} from "./rows";
import type { WorkoutStore } from "./store";

/** A workout in progress, read whole: what the snapshot and the inbox work from. */
export interface ActiveWorkout {
  session: SessionRow;
  settings: AccountSettings;
  progression: Progression;
  warmups: SessionExerciseRow[];
  main: SessionExerciseRow[];
  exercises: ReadonlyMap<string, ExerciseRow>;
  /** Live sets by session exercise, in set order. */
  sets: ReadonlyMap<string, SetRow[]>;
  targets: ReadonlyMap<string, RoutineExerciseRow>;
  previous: ReadonlyMap<string, PreviousSetsByKind>;
  /** The warm-up block's exercises, then the main ones. */
  progress: ExerciseProgress[];
  lastLoggedId: string | null;
}

/** The routine's targets for a workout, its linked warm-up's items first so its own win. */
export async function loadRoutineTargets(
  store: WorkoutStore,
  routineId: string | null,
): Promise<RoutineExerciseRow[]> {
  if (!routineId) return [];
  const routine = await store.get("routines", routineId);
  const ids = [routine?.warmupRoutineId, routineId].filter((id) => id != null);
  const rows = await store.where("routineExercises", "routineId", ids);
  return rows.sort((a, b) => ids.indexOf(a.routineId) - ids.indexOf(b.routineId));
}

/** A workout's live exercises in order, the exercises themselves, and its live sets. */
export async function loadWorkoutRows(store: WorkoutStore, sessionId: string) {
  const items = (await store.where("sessionExercises", "sessionId", [sessionId]))
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.position - b.position);
  const [rawSets, rows] = await Promise.all([
    store.where(
      "sets",
      "sessionExerciseId",
      items.map((item) => item.id),
    ),
    Promise.all(
      [...new Set(items.map((item) => item.exerciseId))].map((id) => store.get("exercises", id)),
    ),
  ]);
  const exercises = new Map(rows.flatMap((row) => (row ? [[row.id, row] as const] : [])));
  const live = resolveCurrentRows(rawSets).filter((set) => !set.deletedAt);
  return { items, exercises, live };
}

/** Sorts a workout's rows into its warm-up block, its lifts and each one's sets. */
export function arrangeWorkout(input: {
  items: readonly SessionExerciseRow[];
  exercises: ReadonlyMap<string, ExerciseRow>;
  live: readonly SetRow[];
  routineExercises: readonly RoutineExerciseRow[];
  dpr: Progression["dpr"];
}): Pick<ActiveWorkout, "warmups" | "main" | "sets" | "targets" | "progress" | "lastLoggedId"> {
  const { items, exercises, live, routineExercises, dpr } = input;
  const { warmups, main } = partitionWarmups(items, (id) => {
    const exercise = exercises.get(id);
    return exercise !== undefined && isWarmupExercise(exercise);
  });
  const targets = workoutTargets(
    routineExercises,
    dpr?.plateau ? { config: dpr.plateau, today: dpr.today } : null,
  );
  const sets = new Map<string, SetRow[]>();
  let last: SetRow | undefined;
  for (const set of [...live].sort((a, b) => a.setIndex - b.setIndex)) {
    if (!last || set.completedAt > last.completedAt) last = set;
    const list = sets.get(set.sessionExerciseId);
    if (list) list.push(set);
    else sets.set(set.sessionExerciseId, [set]);
  }
  return {
    warmups,
    main,
    sets,
    targets,
    progress: workoutProgress({
      items: [...warmups, ...main],
      warmupIds: new Set(warmups.map((item) => item.id)),
      sets: live,
      targets,
      dpr,
    }),
    lastLoggedId: last?.sessionExerciseId ?? null,
  };
}

/** Reads a workout in progress in one go, outside any screen. */
export async function loadActiveWorkout(
  store: WorkoutStore,
  session: SessionRow,
  progression: Progression,
  /** Last time's sets; a caller that reads often can keep them, since only a sync changes them. */
  previousFor: (exerciseId: string) => Promise<PreviousSetsByKind> = (exerciseId) =>
    loadPreviousSets(store, exerciseId, session.id),
): Promise<ActiveWorkout> {
  const [rows, routineExercises, settings] = await Promise.all([
    loadWorkoutRows(store, session.id),
    loadRoutineTargets(store, session.routineId),
    store.settings(),
  ]);
  const previous = new Map(
    await Promise.all(
      [...new Set(rows.items.map((item) => item.exerciseId))].map(
        async (id) => [id, await previousFor(id)] as const,
      ),
    ),
  );
  return {
    session,
    settings,
    progression,
    exercises: rows.exercises,
    previous,
    ...arrangeWorkout({ ...rows, routineExercises, dpr: progression.dpr }),
  };
}
