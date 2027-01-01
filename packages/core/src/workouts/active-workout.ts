import type { PreviousSetsByKind } from "../sessions/previous-performance";
import type { StarterSets } from "../sessions/starter-sets";
import { defaultSetCount } from "../settings/features";
import { resolveCurrentRows } from "../sync/supersede";
import { isWarmupExercise } from "../warmups/category";
import { partitionWarmups } from "../warmups/session-plan";
import type { Progression } from "./exercise-plan";
import { type ExerciseProgress, workoutProgress, workoutStarters, workoutTargets } from "./outline";
import { exercisesWithoutHistory, loadPreviousSets } from "./previous-sets";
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
  /** Starter sets for the lifts never done before (issue #992), by exercise id. */
  starters: ReadonlyMap<string, StarterSets>;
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
  /** What `exercisesWithoutHistory` found. */
  fresh: ReadonlySet<string>;
  settings: AccountSettings;
}): Pick<
  ActiveWorkout,
  "warmups" | "main" | "sets" | "targets" | "starters" | "progress" | "lastLoggedId"
> {
  const { items, exercises, live, routineExercises, dpr, fresh, settings } = input;
  const { warmups, main } = partitionWarmups(items, (id) => {
    const exercise = exercises.get(id);
    return exercise !== undefined && isWarmupExercise(exercise);
  });
  const targets = workoutTargets(
    routineExercises,
    dpr?.plateau ? { config: dpr.plateau, today: dpr.today } : null,
  );
  const setCount = defaultSetCount(settings);
  const starters = workoutStarters({ fresh, exercises, targets, setCount });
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
    starters,
    progress: workoutProgress({
      items: [...warmups, ...main],
      warmupIds: new Set(warmups.map((item) => item.id)),
      sets: live,
      targets,
      starters,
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
  /** Which of these were never done before; kept the same way. */
  freshOf: (exerciseIds: readonly string[]) => Promise<ReadonlySet<string>> = (exerciseIds) =>
    exercisesWithoutHistory(store, exerciseIds, session.id),
): Promise<ActiveWorkout> {
  const [rows, routineExercises, settings] = await Promise.all([
    loadWorkoutRows(store, session.id),
    loadRoutineTargets(store, session.routineId),
    store.settings(),
  ]);
  const exerciseIds = [...new Set(rows.items.map((item) => item.exerciseId))].sort();
  const [previous, fresh] = await Promise.all([
    Promise.all(exerciseIds.map(async (id) => [id, await previousFor(id)] as const)),
    freshOf(exerciseIds),
  ]);
  return {
    session,
    settings,
    progression,
    exercises: rows.exercises,
    previous: new Map(previous),
    ...arrangeWorkout({ ...rows, routineExercises, dpr: progression.dpr, fresh, settings }),
  };
}
