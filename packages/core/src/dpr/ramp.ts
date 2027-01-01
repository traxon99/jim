import type { DprDecision } from "./decide";
import { type LoadStep, roundToIncrement } from "./equipment-increments";
import { RAMP_MAX_STEPS, RAMP_STEP_PCT } from "./presets";

/**
 * Ramped working sets (issue #385): DPR's weight is the session's top set,
 * and the working sets before it build up to it — e.g. 3 sets at 190 become
 * 170 / 180 / 190 — instead of one flat weight for every set. Each set is
 * RAMP_STEP_PCT lighter than the next, never more than RAMP_MAX_STEPS
 * below the top, rounded to the equipment increment and never decreasing.
 */
export function rampWeights(top: number, count: number, increment: LoadStep): number[] {
  if (count <= 0) return [];
  const weights: number[] = [];
  for (let i = 0; i < count; i++) {
    const steps = Math.min(count - 1 - i, RAMP_MAX_STEPS);
    const weight =
      steps === 0 ? top : roundToIncrement(top * (1 - RAMP_STEP_PCT * steps), increment);
    weights.push(Math.min(top, Math.max(weight, weights.at(-1) ?? 0)));
  }
  return weights;
}

/**
 * A top set and its back-offs (issue #908): the first working set at the
 * call's weight, the rest `backoffPct` lighter, rounded to the increment.
 */
export function backoffWeights(
  top: number,
  count: number,
  increment: LoadStep,
  backoffPct: number,
): number[] {
  if (count <= 0) return [];
  const backoff = Math.min(top, roundToIncrement(top * (1 - backoffPct), increment));
  return Array.from({ length: count }, (_, i) => (i === 0 ? top : backoff));
}

/**
 * The suggested weight for each of `count` working sets under a DPR call:
 * ramped up to the call's weight, or a top set and back-offs on a strength
 * profile (`backoffPct`), or flat on a light day (already backed off). Empty
 * when the call has no weight.
 */
export function workingSetWeights(
  decision: Pick<DprDecision, "call" | "weight">,
  count: number,
  increment: LoadStep,
  backoffPct?: number | null,
): number[] {
  if (decision.weight === null || count <= 0) return [];
  if (decision.call === "light")
    return Array.from({ length: count }, () => decision.weight as number);
  if (backoffPct != null) return backoffWeights(decision.weight, count, increment, backoffPct);
  return rampWeights(decision.weight, count, increment);
}
