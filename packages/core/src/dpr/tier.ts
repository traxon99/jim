import { normalizeEquipment } from "./equipment-increments";

/**
 * A lift's tier (PRP v2, issue #907): how central it is to the program, which
 * later decides the progression profile it runs. Main lifts are the big
 * barbell compounds, secondary lifts the other compounds, accessories the
 * isolation work.
 */
export const LIFT_TIERS = ["main", "secondary", "accessory"] as const;
export type LiftTier = (typeof LIFT_TIERS)[number];

export function isLiftTier(value: unknown): value is LiftTier {
  return typeof value === "string" && (LIFT_TIERS as readonly string[]).includes(value);
}

/**
 * The program's PRP goal (issue #907): what the program trains for. Both is
 * the default and runs the strength profile on main lifts and the size
 * profile on the rest.
 */
export const DPR_GOALS = ["strength", "size", "both"] as const;
export type DprGoal = (typeof DPR_GOALS)[number];
export const DEFAULT_DPR_GOAL: DprGoal = "both";

export function isDprGoal(value: unknown): value is DprGoal {
  return typeof value === "string" && (DPR_GOALS as readonly string[]).includes(value);
}

/** A program's goal; a row cached before the column existed counts as Both. */
export function programDprGoal(program: { dprGoal?: string | null } | null | undefined): DprGoal {
  return isDprGoal(program?.dprGoal) ? program.dprGoal : DEFAULT_DPR_GOAL;
}

/** The exercise fields tier inference reads. */
export interface TierExercise {
  name: string;
  equipment?: string | null;
  mechanic?: "compound" | "isolation" | null;
  category?: "strength" | "warmup" | "cardio" | null;
  primaryMuscles?: readonly string[];
  secondaryMuscles?: readonly string[];
}

function normalizedName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isBarbellLoaded(exercise: TierExercise, name: string): boolean {
  const bucket = normalizeEquipment(exercise.equipment);
  if (bucket === "barbell") return true;
  if (bucket !== "other" && bucket !== "ez-bar") return false;
  return /\b(trap bar|hex bar|barbell)\b/.test(name);
}

const NOT_MAIN = /\b(split|bulgarian|lunge|hack|goblet|pistol|jump|single|one leg|one arm)\b/;

/**
 * Whether the name is one of the four main patterns (squat, bench, deadlift,
 * overhead press) or a close variant of one. Romanian and stiff-leg
 * deadlifts, rows, hip thrusts and the like are secondary.
 */
function isMainPattern(name: string): boolean {
  if (NOT_MAIN.test(name)) return false;
  if (/\bsquat\b/.test(name)) return !/\boverhead\b/.test(name);
  if (/\bdeadlift\b/.test(name))
    return !/\b(romanian|stiff|straight leg|rdl|deficit snatch)\b/.test(name);
  if (/\bbench press\b/.test(name)) return !/\b(reverse|machine|smith)\b/.test(name);
  if (/\b(military|overhead|shoulder|push) press\b/.test(name)) {
    return !/\b(arnold|machine|smith|seated dumbbell)\b/.test(name);
  }
  return false;
}

function isCompound(exercise: TierExercise): boolean {
  if (exercise.mechanic) return exercise.mechanic === "compound";
  // A custom exercise with no mechanic: working more than one muscle reads as compound.
  const primary = exercise.primaryMuscles?.length ?? 0;
  const secondary = exercise.secondaryMuscles?.length ?? 0;
  return primary > 1 || primary + secondary > 2;
}

/**
 * Infers a lift's tier from its equipment, mechanic, muscles and name (issue
 * #907). Main = barbell squat, bench, deadlift, overhead press and close
 * barbell variants; secondary = other compounds; accessory = isolation.
 * Anything that isn't strength work reads as accessory.
 */
export function liftTier(exercise: TierExercise): LiftTier {
  if (exercise.category && exercise.category !== "strength") return "accessory";
  if (!isCompound(exercise)) return "accessory";
  const name = normalizedName(exercise.name);
  if (isBarbellLoaded(exercise, name) && isMainPattern(name)) return "main";
  return "secondary";
}

/** A user's per-lift tier overrides, by exercise id (Advanced). */
export type TierOverrides = Readonly<Record<string, LiftTier>>;

/** Drops anything in a stored overrides object that isn't a known tier. */
export function parseTierOverrides(value: unknown): TierOverrides {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, LiftTier> = {};
  for (const [id, tier] of Object.entries(value)) {
    if (isLiftTier(tier)) out[id] = tier;
  }
  return out;
}

/** The tier PRP uses for a lift: the user's override when set, else the inferred one. */
export function resolveLiftTier(
  exercise: TierExercise & { id: string },
  overrides: TierOverrides | null | undefined,
): LiftTier {
  return overrides?.[exercise.id] ?? liftTier(exercise);
}

/** The label shown for a tier. */
export const LIFT_TIER_LABELS: Record<LiftTier, string> = {
  main: "Main",
  secondary: "Secondary",
  accessory: "Accessory",
};

export const DPR_GOAL_LABELS: Record<DprGoal, string> = {
  strength: "Strength",
  size: "Size",
  both: "Both",
};
