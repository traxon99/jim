import type { RepRange } from "./decide";
import type { DprPreset } from "./presets";
import {
  DEFAULT_DPR_GOAL,
  type DprGoal,
  type LiftTier,
  type TierExercise,
  type TierOverrides,
  isDprGoal,
  isLiftTier,
  resolveLiftTier,
} from "./tier";

/**
 * Progression profiles (PRP v2, issue #908): each lift runs the rules for
 * its tier and the program's goal, instead of one rule set for a squat and a
 * lateral raise alike. A profile supplies the default rep range, the RPE cap
 * at the moderate preset, and how the lift moves:
 *
 * - `load`: load-first. One top set is judged against a fixed rep target and
 *   goes up by the smallest step; the sets after it are back-offs.
 * - `double`: double progression. Reps climb to the top of the range on every
 *   set, then the weight goes up by the preset's jump.
 * - `reps`: reps-first over a wide range. As double progression, but the
 *   weight only ever moves one step, reps back to the bottom.
 *
 * The routine's own rep range still wins when it sets one; presets scale the
 * profile (see `profilePreset`) rather than replace it.
 */

export type DprProgressionMode = "load" | "double" | "reps";

export const DPR_PROFILE_NAMES = ["strength", "size", "secondary", "accessory"] as const;
export type DprProfileName = (typeof DPR_PROFILE_NAMES)[number];

export interface DprProfile {
  name: DprProfileName;
  mode: DprProgressionMode;
  /** The rep range used when no routine sets one. */
  repRange: RepRange;
  /** The RPE cap at the moderate preset; other presets shift it (`profilePreset`). */
  rpeCap: number;
  /**
   * Back-off sets after the top set, as a fraction off the top set's weight.
   * Null: the working sets ramp up to the top weight (issue #385) and every
   * set at it is judged.
   */
  backoffPct: number | null;
}

export const DPR_PROFILES: Readonly<Record<DprProfileName, DprProfile>> = {
  strength: {
    name: "strength",
    mode: "load",
    repRange: { low: 3, high: 6 },
    rpeCap: 8,
    backoffPct: 0.1,
  },
  size: {
    name: "size",
    mode: "double",
    repRange: { low: 6, high: 10 },
    rpeCap: 8,
    backoffPct: null,
  },
  secondary: {
    name: "secondary",
    mode: "double",
    repRange: { low: 8, high: 12 },
    rpeCap: 8.5,
    backoffPct: null,
  },
  accessory: {
    name: "accessory",
    mode: "reps",
    repRange: { low: 10, high: 20 },
    rpeCap: 9,
    backoffPct: null,
  },
};

/** The profile for a lift's tier under the program's goal. Both = strength on main lifts. */
export function dprProfile(tier: LiftTier, goal: DprGoal = DEFAULT_DPR_GOAL): DprProfile {
  if (tier === "accessory") return DPR_PROFILES.accessory;
  if (tier === "secondary") return DPR_PROFILES.secondary;
  return goal === "size" ? DPR_PROFILES.size : DPR_PROFILES.strength;
}

/** The moderate preset's cap: profiles' caps are set relative to it. */
const BASE_RPE_CAP = 8;
const MIN_RPE_CAP = 6;
const MAX_RPE_CAP = 9.5;

/**
 * The preset as a profile runs it: the RPE cap moves with the preset
 * (conservative −0.5, aggressive +1 from the profile's), and only double
 * progression takes the preset's % jump. Load-first and reps-first lifts
 * always move by one step.
 */
export function profilePreset(profile: DprProfile, preset: DprPreset): DprPreset {
  const cap = profile.rpeCap + (preset.rpeCap - BASE_RPE_CAP);
  return {
    ...preset,
    rpeCap: Math.min(MAX_RPE_CAP, Math.max(MIN_RPE_CAP, cap)),
    jumpPct: profile.mode === "double" ? preset.jumpPct : null,
  };
}

/**
 * The top set's rep target on a load-first profile: the middle of the range,
 * rounded up (5 on 3–6). Fewer reps hold the weight; under the range is a miss.
 */
export function loadTargetReps(range: RepRange): number {
  return Math.ceil((range.low + range.high) / 2);
}

/**
 * What decides each lift's profile: the program's goal and each lift's tier
 * (the user's override, else the inferred one), by exercise id. Plain data so
 * it can ride along in a snapshot.
 */
export interface DprProfileContext {
  goal: DprGoal;
  tiers: Readonly<Record<string, LiftTier>>;
}

/** The lift's profile, or null when nothing says its tier (the v1 rules then apply). */
export function profileForLift(
  context: DprProfileContext | null | undefined,
  exerciseId: string,
): DprProfile | null {
  const tier = context?.tiers[exerciseId];
  if (!context || !isLiftTier(tier)) return null;
  return dprProfile(tier, isDprGoal(context.goal) ? context.goal : DEFAULT_DPR_GOAL);
}

/**
 * The program whose goal PRP runs (issue #907): the block's program, else the
 * active one. Null when neither is live.
 */
export function goalProgramOf<T extends { id: string; isActive: boolean; deletedAt: Date | null }>(
  programs: readonly T[],
  programId?: string | null,
): T | null {
  const live = programs.filter((program) => !program.deletedAt);
  return (
    live.find((program) => program.id === programId) ??
    live.find((program) => program.isActive) ??
    null
  );
}

/** Every lift's tier (override, else inferred) under one goal. */
export function buildProfileContext(input: {
  exercises: Iterable<TierExercise & { id: string }>;
  overrides?: TierOverrides | null;
  goal: DprGoal;
}): DprProfileContext {
  const tiers: Record<string, LiftTier> = {};
  for (const exercise of input.exercises) {
    tiers[exercise.id] = resolveLiftTier(exercise, input.overrides);
  }
  return { goal: input.goal, tiers };
}
