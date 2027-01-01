import { type DprCallInfo, type DprContext, dprCallFor, dprVolumeSets } from "../dpr/context";
import type { DprSnapshot } from "../dpr/snapshot";
import { type RuleCallInfo, ruleCallFor } from "../progression/lift-calls";
import type { PreviousSetsByKind } from "../sessions/previous-performance";
import type { StarterSets } from "../sessions/starter-sets";
import { restSecondsFor } from "./outline";
import type {
  AccountSettings,
  ExerciseRow,
  RoutineExerciseRow,
  SessionExerciseRow,
  SessionRow,
  SetRow,
} from "./rows";
import type { SessionSetDraftValues } from "./set-draft";
import { type SetPlan, planSets } from "./set-plan";

/** What PRP and the routines' own rules read. */
export interface Progression {
  /** What PRP reads and calls from; null with PRP off or no block. */
  dpr: DprContext | null;
  /** The history custom progression rules read; null when nothing needs it. */
  snapshot: DprSnapshot | null;
}

export interface StrengthPlan {
  dpr: DprCallInfo | null;
  rule: RuleCallInfo | null;
  volumeSets: number | null;
  restSeconds: number;
  plan: SetPlan;
}

/**
 * A strength exercise's calls and set table. The app's card, the widget
 * snapshot and a set logged from the Lock Screen all plan with this, so they
 * can't suggest different numbers.
 */
export function planStrengthExercise(input: {
  session: Pick<SessionRow, "intensity" | "gymId">;
  item: SessionExerciseRow;
  exercise: ExerciseRow | undefined;
  target: RoutineExerciseRow | undefined;
  starter: StarterSets | undefined;
  sets: readonly SetRow[];
  drafts?: ReadonlyMap<number, SessionSetDraftValues>;
  previousSets: PreviousSetsByKind;
  settings: AccountSettings;
  progression: Progression;
}): StrengthPlan {
  const { session, item, exercise, target, sets, previousSets, settings, progression } = input;
  const { exerciseId } = item;
  // The native app can't pick a gym yet, so no gym means unknown, not "none":
  // the machine is taken to be the one the lift was last done on (issue #852).
  const gymId = session.gymId ?? undefined;
  const dpr = progression.dpr
    ? dprCallFor(progression.dpr, exerciseId, target, session.intensity, item.tempo ?? null, gymId)
    : null;
  const rule = progression.snapshot
    ? ruleCallFor({ snapshot: progression.snapshot, exerciseId, target, exercise, settings, gymId })
    : null;
  const volumeSets = dprVolumeSets(progression.dpr, exerciseId, target);
  const drafts = input.drafts ?? new Map();
  return {
    dpr,
    rule,
    volumeSets,
    restSeconds: restSecondsFor(item, target, settings),
    plan: planSets({
      sets,
      drafts,
      previousSets,
      item,
      target,
      starter: input.starter,
      settings,
      dpr,
      rule,
      volumeSets,
    }),
  };
}

type Target = RoutineExerciseRow | undefined;

/** A warm-up or stretch's planned sets, each of reps or of a held time (issue #59). */
export function planWarmupExercise(
  exercise: Pick<ExerciseRow, "trackingType">,
  target: Target,
): { timed: boolean; planned: number | null; targetSets: number } {
  const timed = exercise.trackingType === "time";
  return {
    timed,
    planned: (timed ? target?.targetDurationSeconds : target?.targetRepsLow) ?? null,
    targetSets: target?.targetSets ?? 1,
  };
}

/** What cardio's blank boxes log: this workout's last set, else the routine's time (issue #423). */
export function suggestedCardioSet(
  exercise: Pick<ExerciseRow, "trackingType">,
  target: Target,
  sets: readonly SetRow[],
): { distance: number | null; seconds: number | null } {
  const previous = sets.at(-1);
  const tracksDistance =
    exercise.trackingType === "distance" || exercise.trackingType === "distance_time";
  return {
    distance: tracksDistance && previous?.distance ? Number(previous.distance) : null,
    seconds:
      exercise.trackingType === "distance"
        ? null
        : (previous?.durationSeconds ?? target?.targetDurationSeconds ?? null),
  };
}

/** The set index after every logged one: how warm-ups and cardio, with no table, number sets. */
export const nextSetIndex = (sets: readonly SetRow[]): number =>
  Math.max(-1, ...sets.map((set) => set.setIndex)) + 1;
