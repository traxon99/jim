import type { DprHistoryEntry } from "./decide";
import {
  type IncrementOverrides,
  type LoadStep,
  type WeightUnits,
  normalizeEquipment,
  resolveIncrement,
  roundToIncrement,
  stepSize,
} from "./equipment-increments";

/**
 * Learned weight steps (issue #852): every cable stack and machine has its
 * own pins (100, 107.5, 115…), so PRP works out a lift's step and starting
 * weight from the weights logged on it, one gym at a time, since the same
 * lift is a different machine somewhere else. Derived from history on demand
 * (ADR-016); only the user's own corrections are stored.
 */

export const MACHINE_STEP_TUNING = {
  /** Distinct weights needed before a step is judged. */
  minWeights: 3,
  /** Times the step must show up between neighbouring weights: one typo can't set it. */
  minGaps: 2,
  /** Steps real stacks come in, largest first. */
  candidates: {
    lb: [25, 20, 15, 12.5, 12, 10, 9, 8, 7.5, 6, 5, 4, 2.5, 2, 1],
    kg: [25, 20, 15, 12.5, 10, 9, 8, 7.5, 7, 6, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.25, 1],
  },
} as const;

/** The key a workout with no gym is stored under. */
export const NO_GYM_KEY = "none";

/** A machine's lightest weight and the step between its pins, in `units`. */
export interface MachineStep {
  start: number;
  step: number;
  units: WeightUnits;
}

/** The user's corrections: exercise id → gym id (or `NO_GYM_KEY`) → step. */
export type MachineSteps = Readonly<Record<string, Readonly<Record<string, MachineStep>>>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isMachineStep(value: unknown): value is MachineStep {
  if (!isRecord(value)) return false;
  const { start, step, units } = value;
  return (
    (units === "lb" || units === "kg") &&
    typeof step === "number" &&
    Number.isFinite(step) &&
    step > 0 &&
    step <= 200 &&
    typeof start === "number" &&
    Number.isFinite(start) &&
    start >= 0 &&
    start <= 2000
  );
}

/** Drops anything in the stored corrections that isn't a usable step. */
export function parseMachineSteps(value: unknown): MachineSteps {
  if (!isRecord(value)) return {};
  const out: Record<string, Record<string, MachineStep>> = {};
  for (const [exerciseId, gyms] of Object.entries(value)) {
    if (!isRecord(gyms)) continue;
    const kept = Object.entries(gyms).filter((entry): entry is [string, MachineStep] =>
      isMachineStep(entry[1]),
    );
    if (kept.length > 0) out[exerciseId] = Object.fromEntries(kept);
  }
  return out;
}

/** The corrections with one lift's step at one gym set, or cleared with null. */
export function withMachineStep(
  current: unknown,
  exerciseId: string,
  gymId: string | null,
  next: MachineStep | null,
): MachineSteps {
  const steps: Record<string, Record<string, MachineStep>> = { ...parseMachineSteps(current) };
  const gyms = { ...steps[exerciseId] };
  if (next) gyms[gymId ?? NO_GYM_KEY] = next;
  else delete gyms[gymId ?? NO_GYM_KEY];
  if (Object.keys(gyms).length > 0) steps[exerciseId] = gyms;
  else delete steps[exerciseId];
  return steps;
}

/**
 * The corrections after `fromId` is merged into `toId`: a gym the kept lift
 * already has its own step for keeps it. Null when there's nothing to move.
 */
export function repointMachineSteps(
  current: unknown,
  fromId: string,
  toId: string,
): MachineSteps | null {
  const { [fromId]: moved, ...rest } = parseMachineSteps(current);
  return moved ? { ...rest, [toId]: { ...moved, ...rest[toId] } } : null;
}

/** Only pinned stacks have a step of their own; bars and dumbbells use the equipment's. */
export function hasMachineSteps(equipment: string | null | undefined): boolean {
  const bucket = normalizeEquipment(equipment);
  return bucket === "machine" || bucket === "cable";
}

const cents = (n: number) => Math.round(n * 100);

/** The lowest weight above zero on the same pins as `weight`. */
export function lowestOnStep(weight: number, step: number): number {
  const rest = cents(weight) % cents(step);
  return (rest === 0 ? cents(step) : rest) / 100;
}

/**
 * The step a set of logged weights shows: the largest one that fits every
 * weight and that was seen between neighbouring weights at least twice. Null
 * until there's enough to tell, so the equipment's usual step applies.
 */
export function learnMachineStep(
  weights: Iterable<number>,
  units: WeightUnits,
): { start: number; step: number } | null {
  const sorted = [...new Set([...weights].filter((w) => w > 0).map(cents))].sort((a, b) => a - b);
  const lowest = sorted[0];
  if (lowest === undefined || sorted.length < MACHINE_STEP_TUNING.minWeights) return null;
  const step = MACHINE_STEP_TUNING.candidates[units].find((candidate) =>
    sorted.every((w) => (w - lowest) % cents(candidate) === 0),
  );
  if (step === undefined) return null;
  const gaps = sorted.filter((w, i) => i > 0 && w - (sorted[i - 1] as number) === cents(step));
  if (gaps.length < MACHINE_STEP_TUNING.minGaps) return null;
  return { start: lowestOnStep(lowest / 100, step), step };
}

type StepHistory = readonly Pick<DprHistoryEntry, "exerciseId" | "date" | "gymId" | "sets">[];

/** The gym a lift was last done at; undefined when it never was. */
export function lastGymFor(history: StepHistory, exerciseId: string): string | null | undefined {
  let latest: StepHistory[number] | null = null;
  for (const entry of history) {
    if (entry.exerciseId === exerciseId && (!latest || entry.date > latest.date)) latest = entry;
  }
  return latest ? (latest.gymId ?? null) : undefined;
}

/**
 * Every weight logged on a lift at one gym. Warm-ups don't count: their
 * suggestions come from a % of the working weight, so a ticked one can sit
 * between pins and would hide the machine's step.
 */
export function weightsAtGym(
  history: StepHistory,
  exerciseId: string,
  gymId: string | null,
): number[] {
  return history
    .filter((entry) => entry.exerciseId === exerciseId && (entry.gymId ?? null) === gymId)
    .flatMap((entry) =>
      entry.sets.flatMap((set) =>
        set.kind !== "warmup" && set.weight && set.weight > 0 ? [set.weight] : [],
      ),
    );
}

/** Where a lift's step came from, strongest first. */
export type LoadStepSource = "corrected" | "equipment" | "learned" | "default";

export interface LiftLoadStep {
  loadStep: LoadStep;
  source: LoadStepSource;
  /** The gym the step is for; null for none. */
  gymId: string | null;
}

/**
 * The step PRP and progression rules move a lift by: the user's correction for
 * this machine, else a step they set for the equipment, else what their
 * history shows at this gym, else the equipment's default. Without a gym it's
 * the one the lift was last done at.
 */
export function liftLoadStep(input: {
  history: StepHistory;
  exerciseId: string;
  equipment: string | null | undefined;
  units: WeightUnits;
  increments?: IncrementOverrides | null;
  plates?: readonly (number | string)[] | null;
  machineSteps?: MachineSteps | null;
  gymId?: string | null;
}): LiftLoadStep {
  const { history, exerciseId, equipment, units } = input;
  const gymId = input.gymId === undefined ? (lastGymFor(history, exerciseId) ?? null) : input.gymId;
  const usual = resolveIncrement(equipment, units, input.increments, input.plates);
  const own = input.increments?.[normalizeEquipment(equipment)]?.[units];
  const fallback: LiftLoadStep = {
    loadStep: usual,
    source: own !== undefined && own > 0 ? "equipment" : "default",
    gymId,
  };
  if (!hasMachineSteps(equipment)) return fallback;
  const corrected = input.machineSteps?.[exerciseId]?.[gymId ?? NO_GYM_KEY];
  if (corrected && corrected.units === units) {
    return {
      loadStep: { start: corrected.start, step: corrected.step },
      source: "corrected",
      gymId,
    };
  }
  if (fallback.source === "equipment") return fallback;
  const learned = learnMachineStep(weightsAtGym(history, exerciseId, gymId), units);
  return learned ? { loadStep: learned, source: "learned", gymId } : fallback;
}

export interface StackWeight {
  weight: number;
  /** Logged at this gym, not just worked out from the step. */
  used: boolean;
}

/** Pins shown past the heaviest one used, and the most shown in all. */
const STACK_AHEAD = 3;
const STACK_MAX = 30;

/** The machine's weights around what's been lifted, lightest first, for the exercise card. */
export function stackWeights(loadStep: LoadStep, logged: readonly number[]): StackWeight[] {
  if (logged.length === 0) return [];
  const used = new Set(logged.map(cents));
  const step = stepSize(loadStep);
  const top = roundToIncrement(Math.max(...logged), loadStep, "down");
  const low = roundToIncrement(Math.min(...logged), loadStep, "down");
  const out: StackWeight[] = [];
  for (let n = STACK_AHEAD; out.length < STACK_MAX; n--) {
    const weight = cents(top + n * step) / 100;
    if (weight < low || weight <= 0) break;
    out.unshift({ weight, used: used.has(cents(weight)) });
  }
  return out;
}
