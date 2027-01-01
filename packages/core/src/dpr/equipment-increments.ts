import type { DprPreset } from "./presets";

/**
 * Equipment-aware weight steps for DPR (issue #202): every weight DPR
 * suggests is rounded to what the equipment can actually load.
 */

export type EquipmentBucket =
  | "barbell"
  | "ez-bar"
  | "dumbbell"
  | "machine"
  | "cable"
  | "kettlebell"
  | "other";

export type WeightUnits = "lb" | "kg";

export const DEFAULT_INCREMENTS: Readonly<Record<EquipmentBucket, Record<WeightUnits, number>>> = {
  barbell: { lb: 2.5, kg: 1.25 },
  "ez-bar": { lb: 2.5, kg: 1.25 },
  dumbbell: { lb: 5, kg: 2 },
  machine: { lb: 5, kg: 2.5 },
  cable: { lb: 5, kg: 2.5 },
  kettlebell: { lb: 9, kg: 4 },
  other: { lb: 5, kg: 2.5 },
};

/** User-edited steps, per bucket and unit; anything missing uses the default. */
export type IncrementOverrides = Partial<
  Record<EquipmentBucket, Partial<Record<WeightUnits, number>>>
>;

/**
 * Maps the free-text `exercises.equipment` value (e.g. "e-z curl bar",
 * "Dumbbells", "smith machine") to a bucket. The EZ-bar check runs before
 * the barbell one since "ez bar" variants often also say "bar".
 */
export function normalizeEquipment(text: string | null | undefined): EquipmentBucket {
  const value = (text ?? "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
  if (!value) return "other";
  if (/\bez\b|\be z\b|curl bar/.test(value)) return "ez-bar";
  if (value.includes("barbell")) return "barbell";
  if (value.includes("dumbbell")) return "dumbbell";
  if (value.includes("kettlebell")) return "kettlebell";
  if (value.includes("cable")) return "cable";
  if (value.includes("machine")) return "machine";
  return "other";
}

/**
 * The step PRP moves a lift by. For a bar loaded in pairs, the default never
 * goes below one pair of the user's smallest plate: a 2.5 lb step with
 * 2.5 lb plates suggested 137.5 lb, which needs 1.25s (issue #496). A step
 * the user set themselves is kept as is.
 */
export function resolveIncrement(
  equipment: string | null | undefined,
  units: WeightUnits,
  userOverrides?: IncrementOverrides | null,
  plates?: readonly (number | string)[] | null,
): number {
  const bucket = normalizeEquipment(equipment);
  const override = userOverrides?.[bucket]?.[units];
  if (override !== undefined && override > 0) return override;
  const step = DEFAULT_INCREMENTS[bucket][units];
  if (bucket !== "barbell" && bucket !== "ez-bar") return step;
  const smallest = Math.min(
    ...(plates ?? []).map(Number).filter((p) => Number.isFinite(p) && p > 0),
  );
  if (!Number.isFinite(smallest)) return step;
  return Math.max(step, Math.round(2 * smallest * 100) / 100);
}

/**
 * What a lift can be loaded in: every multiple of a step, or a machine's pins,
 * which start at its lightest weight and go up by its step (issue #852).
 */
export type LoadStep = number | { readonly start: number; readonly step: number };

/** The gap between two neighbouring weights. */
export function stepSize(loadStep: LoadStep): number {
  return typeof loadStep === "number" ? loadStep : loadStep.step;
}

export type RoundMode = "nearest" | "down" | "up";

/**
 * Rounds to a weight the lift can be loaded in, tidying float noise to 2
 * decimals. A machine never goes under its lightest weight, in any mode.
 */
export function roundToIncrement(
  weight: number,
  loadStep: LoadStep,
  mode: RoundMode = "nearest",
): number {
  if (typeof loadStep !== "number") {
    const { start, step } = loadStep;
    if (weight <= start) return start;
    return Math.round((start + roundToIncrement(weight - start, step, mode)) * 100) / 100;
  }
  const increment = loadStep;
  if (increment <= 0) return Math.round(weight * 100) / 100;
  // A small epsilon so 187.49999… (float noise) still counts as 187.5 steps.
  const steps = weight / increment;
  const rounded =
    mode === "down"
      ? Math.floor(steps + 1e-9)
      : mode === "up"
        ? Math.ceil(steps - 1e-9)
        : Math.round(steps);
  return Math.round(rounded * increment * 100) / 100;
}

/**
 * The pin nearest a weight to repeat, the lighter one when it's halfway, so a
 * STAY never gets heavier on a tie. A plain step leaves the weight as lifted.
 */
export function nearestPin(weight: number, loadStep: LoadStep): number {
  if (typeof loadStep === "number") return weight;
  const down = roundToIncrement(weight, loadStep, "down");
  const up = roundToIncrement(weight, loadStep, "up");
  return up - weight < weight - down - 1e-9 ? up : down;
}

/** How much an increase adds: a % of `weight` rounded to the step, min one step. */
export function jumpFor(weight: number, preset: DprPreset, loadStep: LoadStep): number {
  const increment = stepSize(loadStep);
  if (preset.jumpPct === null) return increment;
  return Math.max(increment, roundToIncrement(weight * preset.jumpPct, increment, "nearest"));
}
