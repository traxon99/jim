import type { DprDecision, RepRange } from "./decide";
import { type LoadStep, normalizeEquipment, roundToIncrement } from "./equipment-increments";
import { e1rmTargetWeight } from "./estimate";
import { FAILURE_RPE } from "./presets";
import { workingSetWeights } from "./ramp";
import type { LiftTier } from "./tier";

/**
 * Calibration sets (PRP v2, issue #912). When PRP is unsure of a lift's e1RM
 * it asks for one: the session's top set at a prescribed load for a few reps,
 * taken near failure, with RPE logged. It replaces an ordinary set, and the
 * e1RM filter and the RPE-bias term weigh it most (`estimate.ts`). PRP asks
 * only when the estimate is uncertain (a new lift, a layoff, a range or tempo
 * change), when last session's RPE looked off, when a lift comes back from an
 * injury, or, on a pushed lift, six weeks after the last one. Like every call
 * it is derived from set history, never stored (ADR-016).
 */

export const CALIBRATION_TUNING = {
  /** A pushed lift asks again this long after its last calibration set (or first session). */
  staleDays: 42,
  /** Main lifts calibrate at this rep range. */
  mainReps: { low: 3, high: 5 } as RepRange,
  /** Other lifts start at the bottom of their range, kept within these… */
  minLow: 3,
  maxLow: 8,
  /** …and span this many reps above it. */
  span: 2,
  /** The RPE a calibration set stops at; a rep-out goes to failure. */
  rpe: 9,
  repOutRpe: FAILURE_RPE,
} as const;

export type CalibrationReason = "uncertain" | "rpe_off" | "stale" | "returning";

export interface CalibrationRequest {
  /** The load, rounded down to the lift's increment. */
  weight: number;
  repsLow: number;
  repsHigh: number;
  /** The RPE to stop at: 9, or 10 on a rep-out. */
  rpe: number;
  /** Taken to failure: allowed on accessories and machine, cable and dumbbell lifts. */
  repOut: boolean;
  reason: CalibrationReason;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Equipment a set can be taken to failure on without a spotter or safeties. */
const REP_OUT_EQUIPMENT = new Set(["dumbbell", "kettlebell", "cable", "machine"]);

/**
 * Whether a calibration set may be a rep-out (issue #912): accessories, and
 * machine, cable, dumbbell and kettlebell lifts. Barbell work stops at RPE 9.
 */
export function calibrationRepOut(
  tier: LiftTier | null | undefined,
  equipment: string | null | undefined,
): boolean {
  return tier === "accessory" || REP_OUT_EQUIPMENT.has(normalizeEquipment(equipment));
}

/** The rep range a calibration set aims for: 3–5 on a main lift, else near the bottom of the lift's range. */
export function calibrationReps(tier: LiftTier | null | undefined, repRange: RepRange): RepRange {
  const tune = CALIBRATION_TUNING;
  if (tier === "main") return tune.mainReps;
  const low = Math.min(tune.maxLow, Math.max(tune.minLow, repRange.low));
  return { low, high: low + tune.span };
}

/** Why PRP wants a calibration set now, or null when it doesn't. */
export function calibrationReason(input: {
  decision: Pick<DprDecision, "call" | "estimate">;
  /** The lift is back from an injury and not yet calibrated (rotation reason "returning"). */
  returning?: boolean;
  /** This week's rotation pushes the lift (or there is no rotation). */
  pushed?: boolean;
  now: Date;
}): CalibrationReason | null {
  const { decision } = input;
  const estimate = decision.estimate;
  if (!estimate) return null;
  // A light day, a deload and a call still waiting on RPE aren't the day for a hard set.
  if (decision.call === "light" || decision.call === "deload" || decision.call === "insufficient") {
    return null;
  }
  if (input.returning) return "returning";
  if (estimate.uncertain) return "uncertain";
  if (estimate.lastRpeCheck !== "normal") return "rpe_off";
  const since = estimate.calibratedAt ?? estimate.firstAt;
  const days = (input.now.getTime() - since.getTime()) / DAY_MS;
  if (input.pushed !== false && days >= CALIBRATION_TUNING.staleDays) return "stale";
  return null;
}

/**
 * The calibration set PRP asks for on a lift, or null when it is sure enough.
 * The load is for the top of the rep range at RPE 9 from the estimate, so an
 * estimate that runs high still leaves room for reps at the bottom of it.
 */
export function calibrationRequest(input: {
  decision: Pick<DprDecision, "call" | "estimate">;
  repRange: RepRange;
  tier: LiftTier | null | undefined;
  equipment: string | null | undefined;
  increment: LoadStep;
  rpeBias?: number;
  returning?: boolean;
  pushed?: boolean;
  now: Date;
}): CalibrationRequest | null {
  const reason = calibrationReason(input);
  const estimate = input.decision.estimate;
  if (reason === null || !estimate) return null;
  const reps = calibrationReps(input.tier, input.repRange);
  const repOut = calibrationRepOut(input.tier, input.equipment);
  const weight = roundToIncrement(
    e1rmTargetWeight(estimate.e1rm, reps.high, CALIBRATION_TUNING.rpe, input.rpeBias ?? 0),
    input.increment,
    "down",
  );
  if (!(weight > 0)) return null;
  return {
    weight,
    repsLow: reps.low,
    repsHigh: reps.high,
    rpe: repOut ? CALIBRATION_TUNING.repOutRpe : CALIBRATION_TUNING.rpe,
    repOut,
    reason,
  };
}

/**
 * Which working set (0-based, among the working sets) is the calibration
 * set: the first at the plan's top weight, so it replaces the top set.
 */
export function calibrationSetOrdinal(
  decision: Pick<DprDecision, "call" | "weight">,
  count: number,
  increment: LoadStep,
  backoffPct?: number | null,
): number {
  const weights = workingSetWeights(decision, count, increment, backoffPct);
  if (weights.length === 0) return 0;
  return weights.indexOf(Math.max(...weights));
}
