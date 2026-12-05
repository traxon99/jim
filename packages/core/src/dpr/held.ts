import type { DprDecision, RepRange } from "./decide";
import type { DprRotationLift } from "./rotation";

/**
 * A held lift (PRP v2, issue #911): one the week's rotation isn't pushing.
 * It stays at its current weight with a rep target inside the range and an
 * RPE at or under this, so it keeps what it has and piles up little fatigue.
 */
export const HELD_RPE_CAP = 8;

/**
 * A held lift's call: the engine's UP or STAY becomes STAY at the weight it
 * was judged from, never UP. Its rep target is last time's reps when last
 * time was at that weight (else the call's own target, else the bottom of
 * the range), kept inside the range. DOWN, EASE, a light day and a
 * call still waiting on RPE stand as they are: holding never hides a safety
 * call.
 */
export function applyHeld(decision: DprDecision, repRange: RepRange): DprDecision {
  if (decision.call !== "increase" && decision.call !== "hold") return decision;
  const weight = decision.call === "increase" ? decision.previousWeight : decision.weight;
  if (weight === null) return decision;
  // A lighter last session (issue #938) says nothing about reps at the STAY weight.
  const last = decision.last?.weight === weight ? decision.last.reps : null;
  const reps = last ?? decision.targetReps ?? repRange.low;
  return {
    ...decision,
    call: "hold",
    weight,
    targetReps: Math.min(repRange.high, Math.max(repRange.low, reps)),
    reason: "Held this week — same weight",
    streak: 0,
  };
}

/**
 * Whether this week's rotation holds a lift, so its call STAYs. A lift with
 * no weight logged before the week isn't in the rotation yet, so it keeps
 * the engine's own call while PRP learns it; so does a lift with no entry.
 */
export function rotationHolds(
  entry: Pick<DprRotationLift, "pushed" | "reason"> | null | undefined,
): boolean {
  return entry != null && !entry.pushed && entry.reason !== "no_weight";
}
