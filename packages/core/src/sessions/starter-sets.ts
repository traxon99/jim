/** Sets planned for a lift with no target and no history (issue #992). */
export const DEFAULT_SET_COUNT = 3;
export const SET_COUNT_MIN = 1;
export const SET_COUNT_MAX = 10;

export function isValidDefaultSetCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= SET_COUNT_MIN &&
    value <= SET_COUNT_MAX
  );
}

const REP_TRACKING: ReadonlySet<string> = new Set([
  "weight_reps",
  "bodyweight",
  "weighted_bodyweight",
]);

/** What a lift with nothing to go on plans, until it has a target or a last time. */
export interface StarterSets {
  sets: number;
  /** Null for a lift that isn't counted in reps, like a plank. */
  reps: { low: number; high: number } | null;
}

/**
 * Starter sets for a lift the user has never done (issue #992): their default
 * set count, with 8–12 reps for a compound lift and 10–15 for the rest, the
 * same ranges the program generator gives them.
 */
export function starterSets(
  exercise: { mechanic?: string | null; trackingType?: string | null },
  setCount: number,
): StarterSets {
  const countsReps = REP_TRACKING.has(exercise.trackingType ?? "");
  const reps = exercise.mechanic === "compound" ? { low: 8, high: 12 } : { low: 10, high: 15 };
  return { sets: setCount, reps: countsReps ? reps : null };
}
