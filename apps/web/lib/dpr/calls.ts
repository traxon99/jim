import type {
  DprBlockLiftRow,
  DprBlockRow,
  ExerciseRow,
  InjuryRow,
  ProgramRow,
  RoutineExerciseRow,
  SettingsRow,
} from "@/lib/db/schema";
import { ruleOf } from "@/lib/progression/calls";
import { injuriesAffectPrp } from "@/lib/settings/features";
import {
  type AddedSetPriority,
  type DprCall,
  type DprDecision,
  type DprDeloadPlan,
  type DprLiftCall,
  type DprLogEntry,
  type DprPhaseLiftGoal,
  type DprPlateauConfig,
  type DprRotation,
  type DprUserSettings,
  type ExercisePreference,
  type ExercisePreferenceRowLike,
  type IncrementOverrides,
  type LiftStallSignal,
  type MuscleVolumePlan,
  type OnTrackStatus,
  PRP_MAX_WORKING_SETS,
  type SessionIntensity,
  applyDprProfiles,
  applyPlateauRanges,
  blockDeloads,
  blockLiftGoal,
  blockRotation,
  blockStallSignals,
  blockWeekNumber,
  blockWeeksOf,
  budgetAddedSets,
  buildExercisePreferenceMap,
  buildProfileContext,
  calibrationSetOrdinal,
  callForLift,
  capPrpSets,
  dayKey,
  deloadSets,
  goalProgramOf,
  injuryLimit,
  injuryPrpEffect,
  isRollingPhase,
  isRunningPhase,
  isStrengthExercise,
  liftProgress,
  markInjuredHistory,
  mesocycleVolumePlan,
  parsePlateauConfig,
  parseTierOverrides,
  phaseForecastDate,
  plateauCallFor,
  plateauExtraSets,
  plateauStepForVariant,
  programDprGoal,
  progressionSystemFor,
  rotationHolds,
  volumeAdjustedSets,
  workingSetWeights,
} from "@jim/core";
import { currentBlock, liveBlockLifts } from "./block-select";
import { type DprSnapshot, defaultRepRange } from "./data";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Everything needed to make DPR calls for any lift, gathered once per
 * screen. Null (from `useDprContext`) means no DPR UI at all: DPR is off,
 * no block is running, or the data is still loading.
 */
export interface DprContext {
  snapshot: DprSnapshot;
  settings: SettingsRow;
  block: DprBlockRow;
  /** Focused lifts, by exercise id. */
  lifts: ReadonlyMap<string, DprBlockLiftRow>;
  exercises: ReadonlyMap<string, ExerciseRow>;
  /** Mesocycle mode's weekly set plan by muscle (issue #250); null with the mode off. */
  volume: ReadonlyMap<string, MuscleVolumePlan> | null;
  /** Live injuries (issue #627): a primary hit makes a lift's call a light day, then EASE. */
  injuries: readonly InjuryRow[];
  /**
   * This week's pushed and held lifts (issue #911): a held lift's call is
   * STAY at the same weight, never UP. Null without a block.
   */
  rotation: DprRotation | null;
  /**
   * The block's deload weeks (issue #915): this week's, if it is one, keeps
   * the load and cuts the sets about 40%.
   */
  deload: DprDeloadPlan;
  /** The plateau ladder's accepted rungs and "Not now"s (issue #914). */
  plateau: DprPlateauConfig;
  /** Each focused lift's stall signal (issue #913), for the ladder's next rung. */
  stalls: ReadonlyMap<string, LiftStallSignal>;
  /** Like / Dislike by exercise slug: the ladder never picks a disliked variant. */
  preferences: ReadonlyMap<string, ExercisePreference>;
  /** Today, YYYY-MM-DD. */
  today: string;
  now: Date;
}

/** Null — no DPR UI — when DPR is off or no block is running. */
export function buildDprContext(input: {
  settings: SettingsRow;
  blocks: readonly DprBlockRow[];
  lifts: readonly DprBlockLiftRow[];
  exercises: readonly ExerciseRow[];
  snapshot: DprSnapshot;
  injuries?: readonly InjuryRow[];
  /** For the PRP goal of the block's (else the active) program (issue #908). */
  programs?: readonly ProgramRow[];
  /** Like / Dislike rows: a disliked lift is never pushed (issue #911). */
  preferences?: readonly ExercisePreferenceRowLike[];
  now: Date;
}): DprContext | null {
  if (!input.settings.dprEnabled) return null;
  const block = currentBlock(input.blocks);
  if (!block) return null;
  const exercises = new Map(input.exercises.map((exercise) => [exercise.id, exercise]));
  // With injuries set to tracking only (issue #731), PRP ignores them.
  const injuries = injuriesAffectPrp(input.settings)
    ? (input.injuries ?? []).filter((injury) => !injury.deletedAt)
    : [];
  // Sessions logged while an injury hit the lift's primary muscle count as
  // light days, so they never drag progression down (issue #627).
  const history = markInjuredHistory(
    input.snapshot.history,
    injuries,
    (id) => exercises.get(id),
    (date) => dayKey(date),
  );
  const marked =
    history === input.snapshot.history
      ? input.snapshot
      : { ...input.snapshot, history: [...history] };
  // Each lift runs its tier × goal profile (issue #908), and a range rung's
  // sessions are keyed on its range (issue #914).
  const tierOverrides = parseTierOverrides(input.settings.dprTierOverrides);
  const plateau = parsePlateauConfig(input.settings.dprPlateau);
  const snapshot = applyPlateauRanges(
    applyDprProfiles(
      marked,
      buildProfileContext({
        exercises: input.exercises,
        overrides: tierOverrides,
        goal: programDprGoal(goalProgramOf(input.programs ?? [], block.programId)),
      }),
    ),
    plateau,
    (date) => dayKey(date),
  );
  const blockLifts = liveBlockLifts(input.lifts, block.id);
  const liftIds = [...blockLifts]
    .sort((a, b) => a.position - b.position)
    .map((lift) => lift.exerciseId);
  const rotationFor = (deloadWeeks?: readonly string[]) =>
    blockRotation({
      block,
      liftIds,
      exercises,
      tierOverrides,
      preferences: input.preferences,
      history: snapshot.history,
      injuries,
      sickDays: snapshot.sickDays?.map((day) => ({ day, deletedAt: null })),
      config: input.settings.dprRotation,
      weekStart: input.settings.weekStart,
      deloadWeeks,
      dayKeyOf: (date) => dayKey(date),
      now: input.now,
    });
  // Deload weeks (issue #915) are judged on the rotation without them; a
  // deload week then pushes nothing.
  const baseRotation = rotationFor();
  const deload = blockDeloads({
    block,
    liftIds,
    snapshot,
    settings: dprUserSettings(input.settings),
    rotation: baseRotation,
    weekStart: input.settings.weekStart,
    dayKeyOf: (date) => dayKey(date),
    now: input.now,
  });
  const rotation =
    deload.weeks.length > 0 ? rotationFor(deload.weeks.map((week) => week.week)) : baseRotation;
  // Rows synced before the column existed have no volumeMode: off.
  const volume = block.volumeMode
    ? new Map(
        mesocycleVolumePlan({
          history: snapshot.history,
          exercises,
          block,
          deloadWeek: deload.current !== null,
          deloadWeeks: deload.weeks.map((week) => week.week),
          now: input.now,
        }).map((plan) => [plan.muscle, plan]),
      )
    : null;
  const stalls = blockStallSignals({
    block,
    liftIds,
    snapshot,
    settings: dprUserSettings(input.settings),
    rotation,
    weekStart: input.settings.weekStart,
    dayKeyOf: (date) => dayKey(date),
    now: input.now,
  });
  return {
    snapshot,
    settings: input.settings,
    block,
    lifts: new Map(blockLifts.map((lift) => [lift.exerciseId, lift])),
    exercises,
    volume,
    injuries,
    rotation,
    deload,
    plateau,
    stalls: stalls.lifts,
    preferences: buildExercisePreferenceMap(input.preferences ?? []),
    today: dayKey(input.now),
    now: input.now,
  };
}

interface VolumeSetsParts {
  /** The sets PRP gives the lift, before the workout's budget; null leaves the routine's. */
  sets: number | null;
  /** What the lift gets with nothing added: the routine's count, cut to the 4-set cap. */
  base: number;
  /** Sets over `base` that PRP wants to add. */
  extra: number;
  /** A volume rung asks for some of them. */
  rung: boolean;
}

function volumeSetsParts(
  ctx: DprContext | null,
  exerciseId: string,
  target:
    | (Pick<RoutineExerciseRow, "targetSets"> &
        Partial<Pick<RoutineExerciseRow, "progressionRule">>)
    | null
    | undefined,
): VolumeSetsParts | null {
  const routineSets = target?.targetSets;
  if (!ctx || routineSets == null || routineSets <= 0) return null;
  if (ruleOf(target)) return null;
  const exercise = ctx.exercises.get(exerciseId);
  if (!exercise) return null;
  const strength = isStrengthExercise(exercise);
  const base = strength ? Math.min(routineSets, PRP_MAX_WORKING_SETS) : routineSets;
  const parts = (sets: number | null, rung = false): VolumeSetsParts => ({
    sets,
    base,
    extra: sets === null ? 0 : Math.max(0, sets - base),
    rung,
  });
  // The volume plan cuts a deload week's sets itself.
  const planned = ctx.volume ? volumeAdjustedSets(routineSets, exercise, ctx.volume) : null;
  if (ctx.deload.current) {
    return parts(planned ?? (strength ? deloadSets(routineSets) : null));
  }
  // A volume rung (issue #914) adds a set or two on top of the plan.
  const extra = plateauExtraSets(ctx.plateau, exerciseId, ctx.today);
  if (extra > 0) return parts(capPrpSets((planned ?? routineSets) + extra), true);
  if (planned !== null) return parts(planned);
  return parts(strength && routineSets > PRP_MAX_WORKING_SETS ? PRP_MAX_WORKING_SETS : null);
}

/**
 * This week's working sets for one exercise when PRP changes them, before a
 * workout's budget on added sets (use `dprWorkoutVolumeSets` for a workout):
 * in mesocycle mode (issue #250) the routine's sets scaled by its muscles'
 * plans, in a deload week (issue #915) about 40% fewer, and a volume rung's
 * extra sets (issue #914), never past `PRP_MAX_WORKING_SETS` (issue #938); a
 * routine asking for more than that gets the cap. Null when none applies,
 * the routine sets no count, or the routine item has its own progression
 * rule (issue #255), which then owns its sets: one automatic system per lift
 * (ADR-016).
 */
export function dprVolumeSets(
  ctx: DprContext | null,
  exerciseId: string,
  target:
    | (Pick<RoutineExerciseRow, "targetSets"> &
        Partial<Pick<RoutineExerciseRow, "progressionRule">>)
    | null
    | undefined,
): number | null {
  return volumeSetsParts(ctx, exerciseId, target)?.sets ?? null;
}

/**
 * `dprVolumeSets` for every lift of one workout, in its order, with the sets
 * PRP adds over the routine's held to `PRP_MAX_ADDED_SETS_PER_WORKOUT`
 * across the whole workout (issue #964): a volume rung first, then lifts the
 * rotation pushes this week, then other PRP lifts, then the rest, each in
 * workout order. Cuts are never limited.
 */
export function dprWorkoutVolumeSets(
  ctx: DprContext | null,
  items: readonly {
    exerciseId: string;
    target:
      | (Pick<RoutineExerciseRow, "targetSets"> &
          Partial<Pick<RoutineExerciseRow, "progressionRule">>)
      | null
      | undefined;
  }[],
): (number | null)[] {
  const parts = items.map((item) => volumeSetsParts(ctx, item.exerciseId, item.target));
  const priority = (index: number): AddedSetPriority => {
    const part = parts[index];
    const exerciseId = items[index]?.exerciseId ?? "";
    if (part?.rung) return "rung";
    if (!ctx?.lifts.has(exerciseId)) return "other";
    return dprRotationEntry(ctx, exerciseId)?.pushed ? "pushed" : "focused";
  };
  const granted = budgetAddedSets(
    parts.map((part, index) => ({ extra: part?.extra ?? 0, priority: priority(index) })),
  );
  return parts.map((part, index) => {
    if (!part || part.sets === null || part.extra === 0) return part?.sets ?? null;
    const sets = part.base + (granted[index] ?? 0);
    // Nothing added and nothing cut: the routine's own count stands, as with no PRP.
    return sets === items[index]?.target?.targetSets ? null : sets;
  });
}

export type DprCallInfo = DprLiftCall;

type RoutineTarget = Pick<RoutineExerciseRow, "targetRepsLow" | "targetRepsHigh" | "targetWeight"> &
  Partial<Pick<RoutineExerciseRow, "progressionRule" | "tempo">>;

export function dprUserSettings(settings: SettingsRow): DprUserSettings {
  return {
    units: settings.units,
    aggressiveness: settings.dprAggressiveness,
    increments: settings.dprEquipmentIncrements as IncrementOverrides,
    defaultRange: defaultRepRange(settings),
    plates: settings.availablePlates,
    experience: settings.dprExperience,
  };
}

/**
 * DPR's call for one lift, or null when the lift isn't focused — or when
 * the routine gives it a custom progression rule, which wins (issue #255,
 * ADR-016: one automatic system per lift).
 */
export function dprCallFor(
  ctx: DprContext,
  exerciseId: string,
  target?: RoutineTarget | null,
  /** The session's "how hard today?" pick (issue #235). */
  intensity?: SessionIntensity | null,
  /**
   * The tempo the lift is being done at (issue #916), the session exercise's
   * own when a workout is running; else the routine lift's, else the one it
   * was last done at.
   */
  tempo?: string | null,
): DprCallInfo | null {
  // A variant rung's exercise stands in for its focused lift (issue #914).
  const liftId =
    plateauStepForVariant(ctx.plateau, exerciseId, ctx.today)?.exerciseId ?? exerciseId;
  if (!ctx.lifts.has(liftId)) return null;
  const system = progressionSystemFor({ rule: ruleOf(target), dprFocused: true });
  if (system !== "dpr") return null;
  const fallback = target?.targetWeight == null ? null : Number(target.targetWeight);
  return callForLift({
    snapshot: ctx.snapshot,
    exerciseId,
    equipment: ctx.exercises.get(exerciseId)?.equipment,
    settings: dprUserSettings(ctx.settings),
    target: target ?? null,
    tempo: tempo !== undefined ? tempo : target?.tempo,
    fallbackWeight: Number.isFinite(fallback) ? fallback : null,
    block: ctx.block,
    intensity,
    injuryEffect: injuryPrpEffect({
      exerciseId,
      exercise: ctx.exercises.get(exerciseId),
      injuries: ctx.injuries,
      history: ctx.snapshot.history,
      today: dayKey(ctx.now),
      dayKeyOf: (date) => dayKey(date),
    }),
    injuryLimit: injuryLimit({
      exerciseId,
      injuries: ctx.injuries,
      today: dayKey(ctx.now),
      units: ctx.settings.units,
    }),
    held: dprHeld(ctx, liftId),
    deloadWeek: ctx.deload.current !== null,
    returning: dprRotationEntry(ctx, liftId)?.reason === "returning",
    plateau: plateauCallFor({
      config: ctx.plateau,
      exerciseId,
      history: ctx.snapshot.history,
      dayKeyOf: (date) => dayKey(date),
      today: ctx.today,
    }),
    now: ctx.now,
  });
}

function dprRotationEntry(ctx: DprContext, exerciseId: string) {
  return ctx.rotation?.lifts.find((lift) => lift.exerciseId === exerciseId);
}

/** Whether this week's rotation holds a focused lift (issue #911). */
export function dprHeld(ctx: DprContext, exerciseId: string): boolean {
  return rotationHolds(dprRotationEntry(ctx, exerciseId));
}

/** Calls for every focused lift in a routine, in routine order. */
export function dprCallsForRoutine(
  ctx: DprContext,
  items: readonly (RoutineTarget & {
    exerciseId: string;
    position: number;
    deletedAt: Date | null;
  })[],
  intensity?: SessionIntensity | null,
): DprCallInfo[] {
  return [...items]
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.position - b.position)
    .map((item) => dprCallFor(ctx, item.exerciseId, item, intensity))
    .filter((info): info is DprCallInfo => info !== null);
}

/** e.g. "DPR volume: 4 sets this week (routine: 3)". */
export function dprVolumeLine(volumeSets: number, routineSets: number): string {
  return `PRP volume: ${volumeSets} ${volumeSets === 1 ? "set" : "sets"} this week (routine: ${routineSets})`;
}

export interface DprBadge {
  /** The call's word mark, shown with its arrow: "UP ↑", "STAY →" (`CallMark`). */
  word: string;
  /** The arrow alone, for plain-text lines like the decision log. */
  symbol: string;
  label: string;
  /** Tailwind classes for the pill. */
  className: string;
  /** Tailwind text color for the word mark on its own. */
  textClassName: string;
  /**
   * Tailwind border color for what PRP suggested (issue #712): the dashed
   * outline on the exercise card and on the weight and reps boxes it prefills.
   */
  borderClassName: string;
  /** Tailwind fill and ring for the PRP popover's "Today" tile. */
  softClassName: string;
}

const BADGES: Record<DprCall, DprBadge> = {
  increase: {
    word: "UP",
    symbol: "↑",
    label: "PRP: increase",
    className: "border-green-600 text-green-700 dark:border-green-500 dark:text-green-400",
    textClassName: "text-green-700 dark:text-green-400",
    borderClassName: "border-green-600 dark:border-green-500",
    softClassName: "bg-green-500/10 ring-green-600/40 dark:bg-green-500/15 dark:ring-green-500/45",
  },
  hold: {
    word: "STAY",
    symbol: "→",
    label: "PRP: hold",
    className: "border-zinc-400 text-zinc-600 dark:border-zinc-600 dark:text-zinc-400",
    textClassName: "text-zinc-600 dark:text-zinc-400",
    borderClassName: "border-zinc-500 dark:border-zinc-400",
    softClassName: "bg-zinc-500/10 ring-zinc-500/30 dark:bg-zinc-400/15 dark:ring-zinc-400/35",
  },
  deload: {
    word: "DOWN",
    symbol: "↓",
    label: "PRP: deload",
    className: "border-orange-600 text-orange-700 dark:border-orange-500 dark:text-orange-400",
    textClassName: "text-orange-700 dark:text-orange-400",
    borderClassName: "border-orange-600 dark:border-orange-500",
    softClassName:
      "bg-orange-500/10 ring-orange-600/40 dark:bg-orange-500/15 dark:ring-orange-500/45",
  },
  reenter: {
    word: "EASE",
    symbol: "↘",
    label: "PRP: easing back in",
    className: "border-orange-600 text-orange-700 dark:border-orange-500 dark:text-orange-400",
    textClassName: "text-orange-700 dark:text-orange-400",
    borderClassName: "border-orange-600 dark:border-orange-500",
    softClassName:
      "bg-orange-500/10 ring-orange-600/40 dark:bg-orange-500/15 dark:ring-orange-500/45",
  },
  light: {
    word: "LIGHT",
    symbol: "↓",
    label: "PRP: light day",
    className: "border-sky-600 text-sky-700 dark:border-sky-500 dark:text-sky-400",
    textClassName: "text-sky-700 dark:text-sky-400",
    borderClassName: "border-sky-600 dark:border-sky-500",
    softClassName: "bg-sky-500/10 ring-sky-600/40 dark:bg-sky-500/15 dark:ring-sky-500/45",
  },
  insufficient: {
    word: "RPE",
    symbol: "?",
    label: "PRP: needs RPE",
    className: "border-zinc-400 text-zinc-500 dark:border-zinc-600 dark:text-zinc-500",
    textClassName: "text-zinc-500 dark:text-zinc-500",
    borderClassName: "border-zinc-500 dark:border-zinc-400",
    softClassName: "bg-zinc-500/10 ring-zinc-500/30 dark:bg-zinc-400/15 dark:ring-zinc-400/35",
  },
};

export function dprBadge(call: DprCall): DprBadge {
  return BADGES[call];
}

function formatWeight(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * The in-session "why" line, e.g. "DPR: hit 3×8 @ RPE 7.5 last time → +5 lb"
 * or "DPR: 18 days off — easing back in 5% → 175 lb".
 */
export function dprWhyLine(decision: DprDecision, units: string): string {
  const { call, weight, previousWeight, reason } = decision;
  switch (call) {
    case "increase": {
      const delta = weight !== null && previousWeight !== null ? weight - previousWeight : null;
      return `PRP: ${lowerFirst(reason)} last time${delta ? ` → +${formatWeight(delta)} ${units}` : ""}`;
    }
    case "deload":
    case "reenter":
      return `PRP: ${lowerFirst(reason)}${weight === null ? "" : ` → ${formatWeight(weight)} ${units}`}`;
    case "hold":
    case "light":
      return `PRP: ${lowerFirst(reason)}`;
    case "insufficient":
      return reason === "Add RPE for PRP"
        ? "PRP: add RPE to your working sets so PRP can make a call"
        : "PRP: log this lift with RPE to get a call next time";
  }
}

/**
 * The tip's first line (issue #712): what to lift today, in one shape for
 * every call, e.g. "Target: 185 lb × 11 @ RPE 8". Given the lift's working
 * set count, ramped sets (issue #385) add how they build up to it, e.g.
 * "· sets build 165 → 175 → 185", so the prefilled weights read as part of
 * the plan. Null when PRP has no weight to suggest.
 */
export function dprTargetLine(
  info: DprCallInfo,
  units: string,
  workingSets?: number,
): string | null {
  const { decision } = info;
  if (decision.weight === null) return null;
  let text = `Target: ${formatWeight(decision.weight)} ${units}`;
  if (decision.targetReps !== null) text += ` × ${decision.targetReps}`;
  // A light day is already backed off; an RPE target would undo it.
  if (decision.call !== "light" && decision.call !== "insufficient") {
    text += ` @ RPE ${formatWeight(info.rpeCap)}`;
  }
  const backoffPct = info.profile?.backoffPct ?? null;
  const steps = [
    ...new Set(workingSetWeights(decision, workingSets ?? 0, info.increment, backoffPct)),
  ];
  if (steps.length > 1) {
    text +=
      backoffPct === null
        ? ` · sets build ${steps.map(formatWeight).join(" → ")}`
        : ` · back-offs ${formatWeight(steps[1] as number)}`;
  }
  return text;
}

/**
 * The calibration set PRP asks for (issue #912), as the exercise card shows
 * it: "Calibrate: 185 lb × 3–5 @ RPE 9". Null when PRP isn't asking.
 */
export function dprCalibrationLine(info: DprCallInfo | null, units: string): string | null {
  const calibration = info?.calibration;
  if (!calibration) return null;
  return `Calibrate: ${formatWeight(calibration.weight)} ${units} × ${calibration.repsLow}–${calibration.repsHigh} @ RPE ${calibration.rpe}`;
}

/**
 * Which planned working set is the calibration set (issue #912), by its
 * place among `count` working sets: the plan's top set. Null when PRP isn't
 * asking for one.
 */
export function dprCalibrationOrdinal(info: DprCallInfo | null, count: number): number | null {
  if (!info?.calibration) return null;
  return calibrationSetOrdinal(info.decision, count, info.increment, info.profile?.backoffPct);
}

/**
 * The weight placeholder for a not-yet-logged row: DPR's weight for working
 * sets of a focused lift, else null (use the usual "last time" suggestion).
 * Given the row's place among `count` working sets, the sets ramp up to
 * DPR's weight as the top set (issue #385); a set past the plan, or no
 * place given, gets the top weight.
 */
export function dprWeightPlaceholder(
  info: DprCallInfo | null,
  kind: string,
  set?: { ordinal: number; count: number },
): string | null {
  if (!info || kind !== "working" || info.decision.weight === null) return null;
  const ramp = set
    ? workingSetWeights(info.decision, set.count, info.increment, info.profile?.backoffPct)
    : [];
  return formatWeight(ramp[set?.ordinal ?? -1] ?? info.decision.weight);
}

/** A rep range as the reps box shows it: "8–12", or "8" when both ends meet. */
export function formatRepRange(low: number, high: number): string {
  return low === high ? String(low) : `${low}–${high}`;
}

/**
 * The lift's PRP rep range for working sets (issue #941), shown in the reps
 * box as its placeholder; null (no PRP call, or no rep target) falls back to
 * "last time" reps.
 */
export function dprRepsPlaceholder(info: DprCallInfo | null, kind: string): string | null {
  if (!info || kind !== "working" || info.decision.targetReps === null) return null;
  return formatRepRange(info.repRange.low, info.repRange.high);
}

/**
 * The reps a working set logs when its box is left blank (issue #941): the
 * top of the PRP rep range the box shows. Null where `dprRepsPlaceholder` is.
 */
export function dprRepsFallback(info: DprCallInfo | null, kind: string): number | null {
  if (dprRepsPlaceholder(info, kind) === null) return null;
  return info?.repRange.high ?? null;
}

/** A logged working set of a focused lift with no RPE doesn't count toward DPR. */
export function needsRpeNudge(
  focused: boolean,
  set: { kind: string; rpe: string | number | null },
): boolean {
  return focused && set.kind === "working" && (set.rpe === null || set.rpe === "");
}

export interface DprGoalLine {
  status: OnTrackStatus | null;
  text: string;
}

const STATUS_TEXT: Record<OnTrackStatus, string> = {
  ahead: "ahead",
  on_track: "on track",
  behind: "behind",
};

/**
 * The goal a focused lift is shown against: a fixed block's stored goal, or
 * a rolling phase's forecast to its next deload week (issue #917).
 */
export function dprLiftGoal(ctx: DprContext, lift: DprBlockLiftRow): DprPhaseLiftGoal {
  return blockLiftGoal({
    block: ctx.block,
    stored: liftGoal(lift),
    snapshot: ctx.snapshot,
    exerciseId: lift.exerciseId,
    forecastAt: phaseForecastDate(ctx.deload, ctx.now),
    now: ctx.now,
  });
}

/**
 * The block goal for the PRP popover, e.g. "On track · e1RM 231 → 245". The
 * block's end date (a phase's next deload) is in the popover's header, so it
 * isn't repeated here.
 */
export function dprGoalLine(ctx: DprContext, exerciseId: string): DprGoalLine | null {
  const lift = ctx.lifts.get(exerciseId);
  if (!lift) return null;
  const goal = dprLiftGoal(ctx, lift);
  if (goal.baselineE1rm === null || goal.goalE1rm === null) {
    return { status: null, text: "Goal unlocks after your next session with RPE" };
  }
  const { currentE1rm, status } = liftProgress(ctx.snapshot, exerciseId, ctx.block, goal, ctx.now);
  const label = status ? STATUS_TEXT[status] : "no data yet";
  return {
    status,
    text: `${label.charAt(0).toUpperCase()}${label.slice(1)} · e1RM ${Math.round(currentE1rm ?? goal.baselineE1rm)} → ${Math.round(goal.goalE1rm)}`,
  };
}

export interface DprBlockProgress {
  label: string;
  /** Whole days to `until`. */
  daysLeft: number;
  /** How far through the block (a phase: through this stretch between deloads), 0–1. */
  fraction: number;
  /** The block's end, or a rolling phase's next deload week (issue #917). */
  until: Date;
  untilKind: "end" | "deload";
}

/**
 * Where the block stands for the PRP popover's header: "Week 3 of 4" (or
 * "Deload week"), whole days left, and how far through it is (0–1). A
 * rolling phase (issue #917) has no end: "Week 3", counting down to its next
 * deload week instead.
 */
export function dprBlockProgress(
  block: Pick<DprBlockRow, "startedAt" | "endsAt" | "weeks" | "status"> &
    Partial<Pick<DprBlockRow, "rolling">>,
  now: Date,
  /** This week is a deload week inside the block (issue #915), or the block's whole deload plan. */
  deload: boolean | Pick<DprDeloadPlan, "current" | "next" | "weeks" | "everyWeeks"> = false,
): DprBlockProgress {
  const plan = typeof deload === "boolean" ? null : deload;
  const deloadWeek = typeof deload === "boolean" ? deload : deload.current !== null;
  const elapsed = now.getTime() - block.startedAt.getTime();
  const inDeload = block.status === "deload" || deloadWeek;
  if (isRunningPhase(block)) {
    const until = phaseForecastDate(plan, now);
    // This stretch runs from the phase's start or the end of its last deload week.
    const last = plan?.weeks.filter((week) => week !== plan.current).at(-1);
    const from = last
      ? new Date(`${last.week}T12:00:00Z`).getTime() + WEEK_MS
      : block.startedAt.getTime();
    const span = until.getTime() - from;
    return {
      label: inDeload ? "Deload week" : `Week ${blockWeekNumber(block, now)}`,
      daysLeft: Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY_MS)),
      fraction: span > 0 ? Math.min(1, Math.max(0, (now.getTime() - from) / span)) : 1,
      until,
      untilKind: "deload",
    };
  }
  const total = block.endsAt.getTime() - block.startedAt.getTime();
  const weeks = blockWeeksOf(block, now);
  return {
    label: inDeload ? "Deload week" : `Week ${blockWeekNumber(block, now)} of ${weeks}`,
    daysLeft: Math.max(0, Math.ceil((block.endsAt.getTime() - now.getTime()) / DAY_MS)),
    fraction: total > 0 ? Math.min(1, Math.max(0, elapsed / total)) : 1,
    until: block.endsAt,
    untilKind: "end",
  };
}

/**
 * The popover's one plain sentence on why today's weight is what it is. The
 * numbers are already in the last time / today tiles, so an increase just
 * says it went up; other calls keep the engine's reason, which says what it
 * takes to move.
 */
export function dprPlainWhy(decision: DprDecision): string {
  switch (decision.call) {
    case "increase":
      return decision.reason.startsWith("Beat PRP")
        ? "You beat PRP's call last time, so the weight jumps to catch up."
        : "You cleared the target last time, so the weight goes up.";
    case "insufficient":
      return decision.reason === "Add RPE for PRP"
        ? "Add RPE to your working sets so PRP can make a call."
        : "Log this lift with RPE to get a call next time.";
    default:
      return `${decision.reason}.`.replace(/\.\.$/, ".");
  }
}

export function liftGoal(
  lift: DprBlockLiftRow,
  /** A rolling phase (issue #917) sets no goal to hit: its recap has none. */
  block?: Partial<Pick<DprBlockRow, "rolling">> | null,
): {
  baselineE1rm: number | null;
  goalE1rm: number | null;
} {
  return {
    baselineE1rm: lift.baselineE1rm === null ? null : Number(lift.baselineE1rm),
    goalE1rm: lift.goalE1rm === null || isRollingPhase(block) ? null : Number(lift.goalE1rm),
  };
}

/**
 * A routine's calls counted for its one badge (issue #284): each call with
 * how many lifts got it, most common first; ties keep the order the calls
 * first appear in.
 */
export function dprCallCounts(calls: readonly DprCallInfo[]): { call: DprCall; count: number }[] {
  const counts = new Map<DprCall, number>();
  for (const { decision } of calls) {
    counts.set(decision.call, (counts.get(decision.call) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([call, count]) => ({ call, count }));
}

/** The same counts as text, e.g. "UP ↑2 STAY →1". */
export function dprCallSummary(calls: readonly DprCallInfo[]): string {
  return dprCallCounts(calls)
    .map(({ call, count }) => `${BADGES[call].word} ${BADGES[call].symbol}${count}`)
    .join(" ");
}

function shortDate(date: Date): string {
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A decision-log line, e.g. "Sep 12 · UP ↑ 185→190 · 3×8 @ RPE 7.5". */
export function formatLogEntry(entry: DprLogEntry): string {
  const { decision } = entry;
  const { word, symbol } = dprBadge(decision.call);
  const from = decision.previousWeight;
  const to = decision.weight;
  const move =
    from !== null && to !== null && from !== to
      ? `${formatWeight(from)}→${formatWeight(to)}`
      : to !== null
        ? formatWeight(to)
        : "—";
  const reason = decision.reason.replace(/^Hit /, "");
  return `${shortDate(entry.sessionDate)} · ${word} ${symbol} ${move} · ${reason}`;
}
