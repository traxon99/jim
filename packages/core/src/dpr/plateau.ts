import { type InjuryLike, injuryHit, injuryRuleFor, isInjuryOpenOn } from "../injuries/effects";
import type { DprHistoryEntry, RepRange } from "./decide";
import { normalizeEquipment } from "./equipment-increments";
import type { ExperienceLevel } from "./goal";
import { PRP_MAX_WORKING_SETS } from "./presets";
import { RETURN_SESSIONS_WITHOUT_CALIBRATION, movementPattern } from "./rotation";
import { countsForDpr, isCalibrationSet } from "./set-kinds";
import type { LiftStallSignal } from "./stall";
import { tempoKey } from "./tempo";
import type { LiftTier } from "./tier";

/**
 * The plateau ladder (PRP v2, issue #914). When a lift stalls (#913's `stall`
 * flat or falling), PRP suggests the next rung for it, one at a time, with
 * Accept / Not now:
 *
 * 1. `range`: a different rep range (8–10 → 4–6 and back).
 * 2. `variant`: a close variant (same movement pattern and main muscle, not
 *    disliked, not held by an injury), seeded from the original's e1RM.
 * 3. `tempo`: a paused variant ("3-2-X") of a main squat or press.
 * 4. `volume`: one more working set a session for the lift.
 *
 * Each rung runs 3–6 weeks, then the lift goes back to how it was, asking for
 * a calibration set on its first sessions back. Only accepted rungs and "Not
 * now"s are stored (users.dpr_plateau); the suggestion, the active rung's
 * effect on the call and the return are derived (ADR-016). A lifter-level
 * fatigue response is the #915 deload, not a rung.
 */

export const PLATEAU_RUNGS = ["range", "variant", "tempo", "volume"] as const;
export type PlateauRung = (typeof PLATEAU_RUNGS)[number];

export function isPlateauRung(value: unknown): value is PlateauRung {
  return typeof value === "string" && (PLATEAU_RUNGS as readonly string[]).includes(value);
}

export const PLATEAU_TUNING = {
  /** A rung runs this many weeks unless the user picks 3–6. */
  weeks: 4,
  minWeeks: 3,
  maxWeeks: 6,
  /** "Not now" hides the lift's suggestion this long; the next one is the rung after. */
  snoozeDays: 14,
  /** After a rung ends, the lift trains this long as before until a stall counts again. */
  settleDays: 21,
  /** A variant starts at this share of the original's e1RM. */
  variantSeedShare: 0.9,
  /** The volume rung's extra working sets a session. */
  extraSets: 1,
  /** The paused tempo the tempo rung uses: 3 s down, 2 s pause, up fast. */
  pausedTempo: "3-2-X",
  /** Rungs and snoozes kept in the config; the oldest drop off first. */
  maxEntries: 100,
} as const;

/** An accepted rung for a lift. */
export interface DprPlateauStep {
  /** The stalled lift. */
  exerciseId: string;
  rung: PlateauRung;
  /** The day it was accepted, YYYY-MM-DD. */
  startedOn: string;
  weeks: number;
  /** The day the user ended it early, or null to run its weeks. */
  endedOn: string | null;
  /** The rep range the lift runs at (range rung). */
  range: RepRange | null;
  /** The variant done in the lift's place (variant rung). */
  variantId: string | null;
  /** The tempo the lift runs at (tempo rung). */
  tempo: string | null;
  /** Extra working sets a session (volume rung). */
  extraSets: number | null;
}

/** A "Not now" on a lift's suggested rung. */
export interface DprPlateauSnooze {
  exerciseId: string;
  rung: PlateauRung;
  /** YYYY-MM-DD. */
  on: string;
}

/** The user's plateau config (users.dpr_plateau). Everything else is derived. */
export interface DprPlateauConfig {
  steps: readonly DprPlateauStep[];
  snoozes: readonly DprPlateauSnooze[];
}

export const EMPTY_PLATEAU_CONFIG: DprPlateauConfig = { steps: [], snoozes: [] };

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function lastWhere<T>(items: readonly T[], test: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i] as T;
    if (test(item)) return item;
  }
  return undefined;
}

function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY_KEY_RE.test(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isWeeks(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= PLATEAU_TUNING.minWeeks &&
    value <= PLATEAU_TUNING.maxWeeks
  );
}

function parseRange(value: unknown): RepRange | null {
  if (typeof value !== "object" || value === null) return null;
  const { low, high } = value as Record<string, unknown>;
  if (typeof low !== "number" || typeof high !== "number") return null;
  if (!Number.isInteger(low) || !Number.isInteger(high) || low < 1 || high < low || high > 50) {
    return null;
  }
  return { low, high };
}

function parseStep(value: unknown): DprPlateauStep | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (!isId(raw.exerciseId) || !isPlateauRung(raw.rung) || !isDay(raw.startedOn)) return null;
  if (!isWeeks(raw.weeks)) return null;
  const step: DprPlateauStep = {
    exerciseId: raw.exerciseId,
    rung: raw.rung,
    startedOn: raw.startedOn,
    weeks: raw.weeks,
    endedOn: isDay(raw.endedOn) ? raw.endedOn : null,
    range: parseRange(raw.range),
    variantId: isId(raw.variantId) ? raw.variantId : null,
    tempo: typeof raw.tempo === "string" ? tempoKey(raw.tempo) : null,
    extraSets:
      typeof raw.extraSets === "number" &&
      Number.isInteger(raw.extraSets) &&
      raw.extraSets >= 1 &&
      raw.extraSets <= 2
        ? raw.extraSets
        : null,
  };
  // A rung without what it changes does nothing.
  const payload =
    step.rung === "range"
      ? step.range
      : step.rung === "variant"
        ? step.variantId
        : step.rung === "tempo"
          ? step.tempo
          : step.extraSets;
  return payload === null ? null : step;
}

function parseSnooze(value: unknown): DprPlateauSnooze | null {
  if (typeof value !== "object" || value === null) return null;
  const { exerciseId, rung, on } = value as Record<string, unknown>;
  if (!isId(exerciseId) || !isPlateauRung(rung) || !isDay(on)) return null;
  return { exerciseId, rung, on };
}

/** Reads a stored plateau config, dropping anything malformed. */
export function parsePlateauConfig(value: unknown): DprPlateauConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return EMPTY_PLATEAU_CONFIG;
  }
  const raw = value as Record<string, unknown>;
  const list = <T>(items: unknown, parse: (item: unknown) => T | null): T[] =>
    Array.isArray(items)
      ? items.flatMap((item) => {
          const parsed = parse(item);
          return parsed ? [parsed] : [];
        })
      : [];
  return {
    steps: list(raw.steps, parseStep).slice(-PLATEAU_TUNING.maxEntries),
    snoozes: list(raw.snoozes, parseSnooze).slice(-PLATEAU_TUNING.maxEntries),
  };
}

/** Whether a stored value is a well-formed plateau config (the settings PATCH check). */
export function isValidPlateauConfig(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  for (const [key, parse] of [
    ["steps", parseStep],
    ["snoozes", parseSnooze],
  ] as const) {
    if (!(key in raw)) continue;
    const items = raw[key];
    if (!Array.isArray(items) || items.length > PLATEAU_TUNING.maxEntries) return false;
    if (!items.every((item) => parse(item) !== null)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Rung windows
// ---------------------------------------------------------------------------

/** The first day after the rung: its planned end, or the day the user ended it. */
export function plateauStepEnd(step: DprPlateauStep): string {
  const planned = addDays(step.startedOn, step.weeks * 7);
  return step.endedOn !== null && step.endedOn < planned ? step.endedOn : planned;
}

function runsOn(step: DprPlateauStep, day: string): boolean {
  return step.startedOn <= day && day < plateauStepEnd(step);
}

/** The lift's rung running on `today`, or null. */
export function activePlateauStep(
  config: DprPlateauConfig,
  exerciseId: string,
  today: string,
): DprPlateauStep | null {
  return (
    lastWhere(config.steps, (step) => step.exerciseId === exerciseId && runsOn(step, today)) ?? null
  );
}

/** The variant rung running on `today` that has `variantId` stand in for a lift, or null. */
export function plateauStepForVariant(
  config: DprPlateauConfig,
  variantId: string,
  today: string,
): DprPlateauStep | null {
  return (
    lastWhere(
      config.steps,
      (step) => step.rung === "variant" && step.variantId === variantId && runsOn(step, today),
    ) ?? null
  );
}

/**
 * The lift's last rung once it has ended, while the lift is coming back from
 * it: the first sessions back ask for a calibration set, until one is logged
 * or two sessions are done. The volume rung doesn't change the lift, so it
 * needs none.
 */
export function plateauReturning(input: {
  config: DprPlateauConfig;
  exerciseId: string;
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "date" | "sets">[];
  dayKeyOf: (date: Date) => string;
  today: string;
}): boolean {
  const { config, exerciseId, today } = input;
  if (activePlateauStep(config, exerciseId, today)) return false;
  const last = lastWhere(config.steps, (step) => step.exerciseId === exerciseId);
  if (!last || last.rung === "volume") return false;
  const end = plateauStepEnd(last);
  if (end > today || end <= last.startedOn) return false;
  const since = input.history.filter(
    (entry) => entry.exerciseId === exerciseId && input.dayKeyOf(entry.date) >= end,
  );
  if (since.some((entry) => entry.sets.some((set) => isCalibrationSet(set)))) return false;
  return since.length < RETURN_SESSIONS_WITHOUT_CALIBRATION;
}

/**
 * Re-keys the sessions a range rung ran over to its rep range, so the call,
 * the log and the e1RM filter compare them with each other and not with the
 * lift's usual range. Sessions outside every rung stay as they were.
 */
export function applyPlateauRanges<T extends { history: DprHistoryEntry[] }>(
  snapshot: T,
  config: DprPlateauConfig,
  dayKeyOf: (date: Date) => string,
): T {
  const ranged = config.steps.filter((step) => step.rung === "range" && step.range);
  if (ranged.length === 0) return snapshot;
  let changed = false;
  const history = snapshot.history.map((entry) => {
    const day = dayKeyOf(entry.date);
    const step = lastWhere(ranged, (s) => s.exerciseId === entry.exerciseId && runsOn(s, day));
    if (!step?.range) return entry;
    changed = true;
    return { ...entry, repRange: { ...step.range }, rangeFromDefault: false };
  });
  return changed ? { ...snapshot, history } : snapshot;
}

/**
 * What a lift's call takes from the plateau ladder today (issue #914), for
 * `callForLift`: a running range or tempo rung's key, the original a variant
 * stands in for, or the return from a rung. Null when none applies.
 */
export function plateauCallFor(input: {
  config: DprPlateauConfig;
  exerciseId: string;
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "date" | "sets">[];
  dayKeyOf: (date: Date) => string;
  today: string;
}): {
  repRange?: RepRange | null;
  tempo?: string | null;
  seedFrom?: string | null;
  returning?: boolean;
} | null {
  const { config, exerciseId, today } = input;
  const standIn = plateauStepForVariant(config, exerciseId, today);
  if (standIn) return { seedFrom: standIn.exerciseId };
  const step = activePlateauStep(config, exerciseId, today);
  if (step?.rung === "range" && step.range) return { repRange: step.range };
  if (step?.rung === "tempo" && step.tempo) return { tempo: step.tempo };
  if (step) return null;
  return plateauReturning(input) ? { returning: true } : null;
}

/**
 * How a workout started today does a routine lift under a running rung: the
 * variant in its place, or at the rung's tempo. `tempo` undefined keeps the
 * routine's.
 */
export function plateauWorkoutLift(
  config: DprPlateauConfig,
  exerciseId: string,
  today: string,
): { exerciseId: string; tempo?: string } {
  const step = activePlateauStep(config, exerciseId, today);
  if (step?.rung === "variant" && step.variantId) return { exerciseId: step.variantId };
  if (step?.rung === "tempo" && step.tempo) return { exerciseId, tempo: step.tempo };
  return { exerciseId };
}

/**
 * Working sets (warm-ups and calibration sets left out) in the lift's latest
 * session; null with none.
 */
export function lastWorkingSetCount(
  history: readonly Pick<DprHistoryEntry, "exerciseId" | "date" | "sets">[],
  exerciseId: string,
): number | null {
  let latest: Pick<DprHistoryEntry, "date" | "sets"> | null = null;
  for (const entry of history) {
    if (entry.exerciseId !== exerciseId) continue;
    if (!latest || entry.date > latest.date) latest = entry;
  }
  if (!latest) return null;
  return latest.sets.filter((set) => countsForDpr(set.kind) && !isCalibrationSet(set)).length;
}

/** Extra working sets a running volume rung adds to the lift (issue #914); 0 for none. */
export function plateauExtraSets(
  config: DprPlateauConfig,
  exerciseId: string,
  today: string,
): number {
  const step = activePlateauStep(config, exerciseId, today);
  return step?.rung === "volume" ? (step.extraSets ?? 0) : 0;
}

// ---------------------------------------------------------------------------
// The next rung
// ---------------------------------------------------------------------------

/** What the ladder reads about an exercise. */
export interface PlateauExercise {
  id: string;
  name: string;
  /** The catalog slug: preferences are keyed on it, and a clone shares its original's. */
  slug?: string | null;
  equipment?: string | null;
  mechanic?: "compound" | "isolation" | null;
  category?: "strength" | "warmup" | "cardio" | null;
  trackingType?: string | null;
  primaryMuscles?: readonly string[];
  secondaryMuscles?: readonly string[];
  isArchived?: boolean | null;
  deletedAt?: Date | null;
  /** Set on the user's own exercises; a clone wins over the catalog row it copies. */
  ownerId?: string | null;
}

/**
 * The rep range the range rung moves a lift to. Compounds swing between a
 * heavy 4–6 and 8–10; accessories between 8–12 and 15–20, since one
 * dumbbell step is a big jump at low reps.
 */
export function plateauRange(current: RepRange, tier: LiftTier | null | undefined): RepRange {
  if (tier === "accessory") return current.high > 12 ? { low: 8, high: 12 } : { low: 15, high: 20 };
  return current.high >= 8 ? { low: 4, high: 6 } : { low: 8, high: 10 };
}

const NO_PAUSE_NAME = /\b(deadlift|clean|snatch|jerk|olympic|push press)\b/;

/**
 * The tempo rung's paused tempo, for a main squat, bench or overhead press;
 * null for anything else (deadlifts and Olympic lifts take no tempo).
 */
export function plateauTempo(
  exercise: Pick<PlateauExercise, "name" | "mechanic">,
  tier: LiftTier | null | undefined,
): string | null {
  if (tier !== "main") return null;
  const name = exercise.name.toLowerCase();
  if (NO_PAUSE_NAME.test(name)) return null;
  const pattern = movementPattern(exercise);
  if (pattern !== "squat" && pattern !== "horizontal_push" && pattern !== "vertical_push") {
    return null;
  }
  return PLATEAU_TUNING.pausedTempo;
}

/** An open injury keeps the exercise out: an avoid or light rule, or with no rule a primary hit. */
function injuryKeepsOut(
  injuries: readonly InjuryLike[],
  exercise: PlateauExercise,
  today: string,
): boolean {
  return injuries.some((injury) => {
    if (!isInjuryOpenOn(injury, today)) return false;
    const rule = injuryRuleFor(injury, exercise.id);
    if (rule) return rule.effect === "avoid" || rule.effect === "light";
    return (
      injuryHit(
        {
          primaryMuscles: exercise.primaryMuscles ?? [],
          secondaryMuscles: exercise.secondaryMuscles ?? [],
        },
        injury.area,
      ) === "primary"
    );
  });
}

function overlap(a: readonly string[], b: readonly string[]): number {
  const all = new Set([...a, ...b]);
  if (all.size === 0) return 0;
  return a.filter((muscle) => b.includes(muscle)).length / all.size;
}

/**
 * The closest variant of a lift the user may be given: the same movement
 * pattern (for a compound) and main muscle, weight and reps, not Disliked,
 * not kept out by an open injury, not one of `exclude` (the block's other
 * lifts). Liked first, then ones already trained, then the same equipment,
 * then the most muscle overlap. Null when nothing fits.
 */
export function closeVariant(input: {
  lift: PlateauExercise;
  catalog: readonly PlateauExercise[];
  /** Preferences by slug: a Dislike is never picked. */
  preferences?: ReadonlyMap<string, "like" | "dislike">;
  injuries?: readonly InjuryLike[];
  /** Exercise ids the user has trained, preferred over ones they haven't. */
  trained?: ReadonlySet<string>;
  exclude?: ReadonlySet<string>;
  today: string;
}): PlateauExercise | null {
  const { lift, today } = input;
  const main = lift.primaryMuscles?.[0];
  if (!main) return null;
  const pattern = movementPattern(lift);
  const liftSlug = lift.slug ?? null;
  const equipment = normalizeEquipment(lift.equipment);
  const preferenceOf = (exercise: PlateauExercise) =>
    exercise.slug ? input.preferences?.get(exercise.slug) : undefined;

  // A user's clone shares its catalog row's slug; keep one per slug, the clone.
  const bySlug = new Map<string, PlateauExercise>();
  for (const exercise of input.catalog) {
    const key = exercise.slug ?? exercise.id;
    const kept = bySlug.get(key);
    if (!kept || (!kept.ownerId && exercise.ownerId)) bySlug.set(key, exercise);
  }

  const candidates = [...bySlug.values()].filter((exercise) => {
    if (exercise.id === lift.id || (liftSlug !== null && exercise.slug === liftSlug)) return false;
    if (exercise.deletedAt || exercise.isArchived) return false;
    if (exercise.category && exercise.category !== "strength") return false;
    if (exercise.trackingType && exercise.trackingType !== "weight_reps") return false;
    if (input.exclude?.has(exercise.id)) return false;
    if (preferenceOf(exercise) === "dislike") return false;
    if (!(exercise.primaryMuscles ?? []).includes(main)) return false;
    if (
      pattern !== null ? movementPattern(exercise) !== pattern : exercise.mechanic !== lift.mechanic
    )
      return false;
    return !injuryKeepsOut(input.injuries ?? [], exercise, today);
  });

  const score = (exercise: PlateauExercise) =>
    [
      preferenceOf(exercise) === "like" ? 1 : 0,
      input.trained?.has(exercise.id) ? 1 : 0,
      normalizeEquipment(exercise.equipment) === equipment ? 1 : 0,
      overlap(exercise.primaryMuscles ?? [], lift.primaryMuscles ?? []),
    ] as const;
  return (
    candidates
      .map((exercise) => ({ exercise, score: score(exercise) }))
      .sort((a, b) => {
        for (let i = 0; i < a.score.length; i++) {
          const diff = (b.score[i] as number) - (a.score[i] as number);
          if (diff !== 0) return diff;
        }
        return a.exercise.name.localeCompare(b.exercise.name);
      })[0]?.exercise ?? null
  );
}

/** The rung PRP suggests for a stalled lift, ready to accept as it stands. */
export interface PlateauSuggestion {
  exerciseId: string;
  rung: PlateauRung;
  weeks: number;
  range: RepRange | null;
  variant: { id: string; name: string } | null;
  tempo: string | null;
  extraSets: number | null;
}

/** One rung's change for a lift, or null when the rung doesn't fit it. */
export function plateauRungFor(
  rung: PlateauRung,
  input: {
    lift: PlateauExercise;
    tier: LiftTier | null | undefined;
    repRange: RepRange;
    tempo: string | null;
    variant: () => PlateauExercise | null;
    /**
     * The working sets the lift gets a session now: at the 4-set cap
     * (issue #938) the volume rung has nothing to add, so it doesn't fit.
     */
    workingSets?: number | null;
  },
): Omit<PlateauSuggestion, "exerciseId" | "weeks"> | null {
  const none = { range: null, variant: null, tempo: null, extraSets: null };
  switch (rung) {
    case "range": {
      const range = plateauRange(input.repRange, input.tier);
      return range.low === input.repRange.low && range.high === input.repRange.high
        ? null
        : { ...none, rung, range };
    }
    case "variant": {
      const variant = input.variant();
      return variant ? { ...none, rung, variant: { id: variant.id, name: variant.name } } : null;
    }
    case "tempo": {
      const tempo = plateauTempo(input.lift, input.tier);
      return tempo && tempo !== tempoKey(input.tempo) ? { ...none, rung, tempo } : null;
    }
    case "volume":
      return input.workingSets != null && input.workingSets >= PRP_MAX_WORKING_SETS
        ? null
        : { ...none, rung, extraSets: PLATEAU_TUNING.extraSets };
  }
}

/** Why the lift has no suggestion, or null when it has one. */
export type PlateauHold =
  /** Not stalled. */
  | "not_stalled"
  /** A rung is running. */
  | "active"
  /** Back from a rung for less than three weeks. */
  | "settling"
  /** "Not now" in the last two weeks. */
  | "snoozed"
  /** No rung fits the lift. */
  | "none_fits";

/**
 * The next rung for a stalled lift, or why there is none. The ladder goes in
 * order from the rung after the last one tried or put off, round again after
 * the fourth, skipping rungs that don't fit (no variant, a lift that takes no
 * pause).
 */
export function plateauSuggestion(input: {
  config: DprPlateauConfig;
  lift: PlateauExercise;
  tier: LiftTier | null | undefined;
  signal: Pick<LiftStallSignal, "stalled"> | null | undefined;
  /** The range and tempo the lift's call runs at now. */
  repRange: RepRange;
  tempo: string | null;
  level?: ExperienceLevel | null;
  catalog: readonly PlateauExercise[];
  preferences?: ReadonlyMap<string, "like" | "dislike">;
  injuries?: readonly InjuryLike[];
  trained?: ReadonlySet<string>;
  exclude?: ReadonlySet<string>;
  /** The lift's working sets a session now (`lastWorkingSetCount`), for the volume rung. */
  workingSets?: number | null;
  today: string;
}): { suggestion: PlateauSuggestion | null; hold: PlateauHold | null } {
  const { config, lift, today } = input;
  const id = lift.id;
  const none = (hold: PlateauHold) => ({ suggestion: null, hold });
  if (!input.signal?.stalled) return none("not_stalled");
  if (activePlateauStep(config, id, today)) return none("active");
  const lastStep = lastWhere(config.steps, (step) => step.exerciseId === id);
  if (lastStep && addDays(plateauStepEnd(lastStep), PLATEAU_TUNING.settleDays) > today) {
    return none("settling");
  }
  const lastSnooze = lastWhere(config.snoozes, (snooze) => snooze.exerciseId === id);
  if (lastSnooze && addDays(lastSnooze.on, PLATEAU_TUNING.snoozeDays) > today) {
    return none("snoozed");
  }

  // The rung after whichever was tried or put off last.
  const last =
    lastSnooze && (!lastStep || lastSnooze.on >= lastStep.startedOn)
      ? lastSnooze.rung
      : (lastStep?.rung ?? null);
  const start = last === null ? 0 : (PLATEAU_RUNGS.indexOf(last) + 1) % PLATEAU_RUNGS.length;
  let variant: PlateauExercise | null | undefined;
  const findVariant = () => {
    if (variant === undefined) {
      variant = closeVariant({
        lift,
        catalog: input.catalog,
        preferences: input.preferences,
        injuries: input.injuries,
        trained: input.trained,
        exclude: input.exclude,
        today,
      });
    }
    return variant;
  };
  for (let i = 0; i < PLATEAU_RUNGS.length; i++) {
    const rung = PLATEAU_RUNGS[(start + i) % PLATEAU_RUNGS.length] as PlateauRung;
    const change = plateauRungFor(rung, {
      lift,
      tier: input.tier,
      repRange: input.repRange,
      tempo: input.tempo,
      variant: findVariant,
      workingSets: input.workingSets,
    });
    if (change) {
      return {
        suggestion: { exerciseId: id, weeks: PLATEAU_TUNING.weeks, ...change },
        hold: null,
      };
    }
  }
  return none("none_fits");
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/** One edit to the plateau config, from the app's Accept / Not now / End or the MCP tool. */
export type DprPlateauChange =
  | { accept: PlateauSuggestion }
  | { snooze: string; rung: PlateauRung }
  | { end: string };

/**
 * The config after one edit on `today`. Accepting starts the rung today (and
 * ends any other rung of the lift); ending one started today removes it, as
 * if it was never accepted.
 */
export function applyPlateauChange(
  config: DprPlateauConfig,
  change: DprPlateauChange,
  today: string,
): DprPlateauConfig {
  let { steps, snoozes } = config;
  const endFor = (exerciseId: string) => {
    steps = steps.flatMap((step) => {
      if (step.exerciseId !== exerciseId || !runsOn(step, today)) return [step];
      return step.startedOn === today ? [] : [{ ...step, endedOn: today }];
    });
  };
  if ("accept" in change) {
    const s = change.accept;
    endFor(s.exerciseId);
    steps = [
      ...steps,
      {
        exerciseId: s.exerciseId,
        rung: s.rung,
        startedOn: today,
        weeks: isWeeks(s.weeks) ? s.weeks : PLATEAU_TUNING.weeks,
        endedOn: null,
        range: s.rung === "range" ? s.range : null,
        variantId: s.rung === "variant" ? (s.variant?.id ?? null) : null,
        tempo: s.rung === "tempo" ? tempoKey(s.tempo) : null,
        extraSets: s.rung === "volume" ? s.extraSets : null,
      },
    ];
  } else if ("snooze" in change) {
    snoozes = [...snoozes, { exerciseId: change.snooze, rung: change.rung, on: today }];
  } else {
    endFor(change.end);
  }
  return {
    steps: steps.slice(-PLATEAU_TUNING.maxEntries),
    snoozes: snoozes.slice(-PLATEAU_TUNING.maxEntries),
  };
}

/** The config as stored: plain arrays, no readonly. */
export function plateauConfigJson(config: DprPlateauConfig): {
  steps: DprPlateauStep[];
  snoozes: DprPlateauSnooze[];
} {
  return { steps: [...config.steps], snoozes: [...config.snoozes] };
}
