import { type DprContext, dprVolumeSets } from "../dpr/context";
import { type DprPlateauConfig, plateauWorkoutLift } from "../dpr/plateau";
import { ruleOf } from "../progression/lift-calls";
import { type FocusExerciseCandidate, isFocusExerciseComplete } from "../sessions/focus-exercise";
import { isLastRemainingSet } from "../sessions/last-set";
import { type StarterSets, starterSets } from "../sessions/starter-sets";
import { type SupersetItem, supersetFollowUp } from "../supersets/supersets";
import { isCardioExercise, isWarmupExercise } from "../warmups/category";
import type {
  AccountSettings,
  ExerciseRow,
  RoutineExerciseRow,
  SessionExerciseRow,
  SetRow,
} from "./rows";

/**
 * What the routine asks of each exercise in the workout, by exercise id. Pass
 * a linked warm-up routine's items first, so the workout's own routine wins
 * where both have an exercise. A variant rung's exercise (issue #914) takes
 * its lift's sets and reps.
 */
export function workoutTargets(
  routineExercises: readonly RoutineExerciseRow[],
  plateau: { config: DprPlateauConfig; today: string } | null,
): Map<string, RoutineExerciseRow> {
  const targets = new Map<string, RoutineExerciseRow>();
  for (const item of routineExercises) {
    if (!item.deletedAt) targets.set(item.exerciseId, item);
  }
  if (plateau) {
    for (const item of [...targets.values()]) {
      const { exerciseId } = plateauWorkoutLift(plateau.config, item.exerciseId, plateau.today);
      if (exerciseId !== item.exerciseId && !targets.has(exerciseId)) {
        targets.set(exerciseId, { ...item, exerciseId, targetWeight: null });
      }
    }
  }
  return targets;
}

/**
 * Starter sets (issue #992): a main lift never done before plans the default
 * set count and a rep range where the routine gives no target. By exercise id.
 */
export function workoutStarters(input: {
  /** What `exercisesWithoutHistory` found. */
  fresh: Iterable<string>;
  exercises: ReadonlyMap<string, ExerciseRow>;
  targets: ReadonlyMap<string, RoutineExerciseRow>;
  setCount: number;
}): Map<string, StarterSets> {
  const starters = new Map<string, StarterSets>();
  for (const exerciseId of input.fresh) {
    const exercise = input.exercises.get(exerciseId);
    if (!exercise || isCardioExercise(exercise) || isWarmupExercise(exercise)) continue;
    // A custom rule plans its own sets and reps.
    if (ruleOf(input.targets.get(exerciseId)) !== null) continue;
    starters.set(exerciseId, starterSets(exercise, input.setCount));
  }
  return starters;
}

/**
 * How many sets an exercise plans: the routine's target plus any warm-up
 * sets added from its ⋯ menu (issue #271). Null when there's neither, and
 * with warm-ups but no target, at least one working set after them.
 */
export function plannedSetCountFor(
  item: Pick<SessionExerciseRow, "warmupSets">,
  target: Pick<RoutineExerciseRow, "targetSets"> | undefined,
): number | null {
  const targetSets = target?.targetSets ?? null;
  const warmupSets = item.warmupSets ?? 0;
  if (targetSets == null) return warmupSets > 0 ? warmupSets + 1 : null;
  return targetSets + warmupSets;
}

/** The rest after an exercise's sets: this workout's own, else the routine's, else the default. */
export function restSecondsFor(
  item: Pick<SessionExerciseRow, "restSeconds">,
  target: Pick<RoutineExerciseRow, "targetRestSeconds"> | undefined,
  settings: Pick<AccountSettings, "defaultRestSeconds">,
): number {
  return (
    item.restSeconds ?? target?.targetRestSeconds ?? (Number(settings.defaultRestSeconds) || 90)
  );
}

export interface AfterSet {
  /** Start the rest timer; false also means stop one still running. */
  rest: boolean;
  /** The exercise to move on to, in a superset. */
  nextId: string | null;
}

/**
 * What follows a logged set. No rest after the workout's final set (issue
 * #231): there's no next set to rest for. Warm-ups don't count; they have
 * their own timer. In a superset (issue #228) the rest comes after each
 * round, not each set. A rest of 0 is the ⋯ menu's "Off" (issue #271).
 */
export function afterSetLogged(input: {
  /** The main exercises in order, warm-ups left out. */
  items: readonly SupersetItem[];
  /** Each main exercise's progress before this set. */
  progress: readonly (FocusExerciseCandidate & { id: string })[];
  loggedId: string;
  restSeconds: number;
  /** Planned sets still unlogged in the exercise just logged. */
  remaining: number;
}): AfterSet {
  const { items, progress, loggedId, restSeconds, remaining } = input;
  const mainIds = new Set(items.map((item) => item.id));
  const others = progress.filter((entry) => entry.id !== loggedId && mainIds.has(entry.id));
  if (isLastRemainingSet(remaining, others)) return { rest: false, nextId: null };
  const progressById = new Map(progress.map((entry) => [entry.id, entry]));
  const followUp = supersetFollowUp(items, loggedId, (id) => {
    if (id === loggedId) return remaining === 0;
    const entry = progressById.get(id);
    return entry != null && isFocusExerciseComplete(entry);
  });
  return { rest: followUp.rest && restSeconds > 0, nextId: followUp.nextId };
}

export interface ExerciseProgress extends FocusExerciseCandidate {
  id: string;
}

/**
 * How far along each exercise is. A main exercise is done once its working
 * sets are: warm-up sets, from the ⋯ menu or a set switched to one, ride on
 * top of the routine's target rather than counting toward it. A warm-up
 * block's exercises log nothing but warm-ups, so there every set counts.
 */
export function workoutProgress(input: {
  items: readonly SessionExerciseRow[];
  warmupIds: ReadonlySet<string>;
  /** The workout's live sets. */
  sets: readonly SetRow[];
  targets: ReadonlyMap<string, RoutineExerciseRow>;
  starters: ReadonlyMap<string, StarterSets>;
  dpr: DprContext | null;
}): ExerciseProgress[] {
  const all = new Map<string, number>();
  const working = new Map<string, number>();
  for (const { sessionExerciseId, kind } of input.sets) {
    all.set(sessionExerciseId, (all.get(sessionExerciseId) ?? 0) + 1);
    if (kind === "warmup") continue;
    working.set(sessionExerciseId, (working.get(sessionExerciseId) ?? 0) + 1);
  }
  return input.items.map((item) => {
    const target = input.targets.get(item.exerciseId);
    return input.warmupIds.has(item.id)
      ? {
          id: item.id,
          loggedSetCount: all.get(item.id) ?? 0,
          targetSetCount: plannedSetCountFor(item, target),
        }
      : {
          id: item.id,
          loggedSetCount: working.get(item.id) ?? 0,
          targetSetCount:
            dprVolumeSets(input.dpr, item.exerciseId, target) ??
            target?.targetSets ??
            input.starters.get(item.exerciseId)?.sets ??
            null,
        };
  });
}
