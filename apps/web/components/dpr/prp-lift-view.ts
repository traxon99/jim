import type { DprBlockLiftRow, ExerciseRow } from "@/lib/db/schema";
import { type DprCallInfo, type DprContext, dprCallFor, dprLiftGoal } from "@/lib/dpr/calls";
import {
  type DprLiftProgress,
  type DprPhaseLiftGoal,
  type DprRotationLift,
  type E1rmPoint,
  type PredictedOneRepMax,
  activePlateauStep,
  e1rmSeries,
  exerciseDisplayName,
  liftProgress,
  predictedE1rm,
} from "@jim/core";

const SERIES_LOOKBACK_MS = 28 * 24 * 60 * 60 * 1000;

/** What the Progression screens show for one focused lift (issue #980). */
export interface PrpLiftView {
  lift: DprBlockLiftRow;
  exercise: ExerciseRow | undefined;
  name: string;
  /** Today's call; a running variant rung's call is the variant's (issue #914). */
  call: DprCallInfo | null;
  goal: DprPhaseLiftGoal;
  progress: DprLiftProgress;
  /** e1RM from four weeks before the block started. */
  series: E1rmPoint[];
  prediction: PredictedOneRepMax | null;
  rotation: DprRotationLift | null;
}

export function buildLiftView(context: DprContext, lift: DprBlockLiftRow): PrpLiftView {
  const exercise = context.exercises.get(lift.exerciseId);
  const goal = dprLiftGoal(context, lift);
  const rung = activePlateauStep(context.plateau, lift.exerciseId, context.today);
  return {
    lift,
    exercise,
    name: exercise ? exerciseDisplayName(exercise) : "Exercise",
    call: dprCallFor(
      context,
      rung?.rung === "variant" && rung.variantId ? rung.variantId : lift.exerciseId,
    ),
    goal,
    progress: liftProgress(context.snapshot, lift.exerciseId, context.block, goal, context.now),
    series: e1rmSeries(context.snapshot.history, lift.exerciseId).filter(
      (p) => p.date >= new Date(context.block.startedAt.getTime() - SERIES_LOOKBACK_MS),
    ),
    prediction: predictedE1rm(context.snapshot.history, lift.exerciseId, context.now),
    rotation:
      context.rotation?.rotating === true
        ? (context.rotation.lifts.find((entry) => entry.exerciseId === lift.exerciseId) ?? null)
        : null,
  };
}

/** "195 lb × 8 · RPE 8": today's target, without the "Target:" label. Null with no weight. */
export function targetParts(
  call: DprCallInfo | null,
): { weight: number; reps: number | null; rpe: number | null } | null {
  const weight = call?.decision.weight ?? null;
  if (!call || weight === null) return null;
  const { decision } = call;
  const rpe = decision.call === "light" || decision.call === "insufficient" ? null : call.rpeCap;
  return { weight, reps: decision.targetReps, rpe };
}
