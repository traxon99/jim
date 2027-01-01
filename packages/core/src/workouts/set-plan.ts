import {
  type DprCallInfo,
  dprCalibrationOrdinal,
  dprRepsFallback,
  dprRepsPlaceholder,
  dprWeightPlaceholder,
  formatRepRange,
} from "../dpr/context";
import {
  type RuleCallInfo,
  ruleRepsPlaceholder,
  ruleWeightPlaceholder,
} from "../progression/lift-calls";
import { warmupRamp } from "../sessions/exercise-extras";
import { remainingPlannedSetCount } from "../sessions/last-set";
import {
  type PreviousSet,
  type PreviousSetsByKind,
  plannedSetRowCount,
  prefillWeightForSet,
  setKindOrdinals,
} from "../sessions/previous-performance";
import type { StarterSets } from "../sessions/starter-sets";
import type {
  AccountSettings,
  ExerciseRow,
  RoutineExerciseRow,
  SessionExerciseRow,
  SetRow,
} from "./rows";
import {
  type SessionSetDraftValues,
  type SetDraftProblem,
  carriableWeight,
  parseSetDraftNumber,
  parseSetDraftRpe,
  setDraftProblem,
} from "./set-draft";
import { type SetKind, setNumberLabels } from "./set-kinds";

export interface SetPlanInput {
  /** The exercise's live logged sets, in set order. */
  sets: readonly SetRow[];
  /** Rows the lifter has typed in or changed the kind of, by set index. */
  drafts: ReadonlyMap<number, SessionSetDraftValues>;
  previousSets: PreviousSetsByKind;
  item: Pick<SessionExerciseRow, "warmupSets" | "addedSets" | "skippedSetIndices">;
  target:
    | Pick<RoutineExerciseRow, "targetSets" | "targetRepsLow" | "targetRepsHigh" | "targetWeight">
    | null
    | undefined;
  /** Starter sets for a lift never done before (issue #992): what the target leaves out. */
  starter?: StarterSets | null;
  settings: Pick<AccountSettings, "units" | "defaultBarWeight">;
  /** PRP's call, when this is a focused lift. */
  dpr: DprCallInfo | null;
  /** The routine's custom progression rule's call (issue #255); never alongside `dpr`. */
  rule: RuleCallInfo | null;
  /** This week's working sets when PRP changes them (`dprVolumeSets`). */
  volumeSets: number | null;
}

/** What a strength exercise's set table shows, and what each row logs. */
export interface SetPlan {
  /** How many working sets are planned, added ones included. */
  workingTarget: number;
  /** The plan in words, e.g. "3 × 8–12", for a lift with no last time; null with nothing planned. */
  targetText: string | null;
  /** A never-done lift's rep range, when the routine gives none (issue #992). */
  starterReps: { low: number; high: number } | null;
  /** Rows still to log, by set index. */
  toLog: number[];
  /** The row the lifter logs next: the first still to log, else one past the last. */
  nextIndex: number;
  /** The last set logged, by position. */
  lastSet: SetRow | undefined;
  /** Last time's working set to beat next. */
  previous: PreviousSet | undefined;
  /** "W", "1", "2"… for the logged rows, then the rows to log. */
  rowLabels: string[];
  nextLabel: string;
  calibrationLogged: boolean;
  draftFor(index: number): SessionSetDraftValues;
  kindAt(index: number): string;
  isCalibrationRow(index: number): boolean;
  /** The weight a blank box shows, and logs. */
  suggestedWeightFor(index: number): string;
  /** The reps a blank box shows: a number, or PRP's range. */
  suggestedRepsFor(index: number): string;
  /** The suggestion is PRP's own, so the box gets its call's outline (issue #712). */
  dprSuggestsWeight(index: number): boolean;
  dprSuggestsReps(index: number): boolean;
  /** What logging a row saves: what's typed, else what's suggested. */
  valuesFor(index: number): {
    weight: number | null;
    reps: number | null;
    rpe: number | null;
    kind: SetKind;
    calibration: boolean;
  };
  /**
   * Why a row can't be logged as it stands (issue #985), or null when it can.
   * A barbell or machine lift's working set needs a weight.
   */
  problemWith(
    index: number,
    exercise: Pick<ExerciseRow, "trackingType"> | null | undefined,
  ): SetDraftProblem | null;
  /** Planned rows left once this one is logged. */
  remainingAfterLogging(index: number): number;
}

/**
 * The set table of one strength exercise. Preloaded sets (issue #121): every
 * set the routine or last time's workout calls for gets its own row, ready
 * to log one tap at a time. Drafts hold only rows the lifter has edited;
 * everything else is computed fresh from the plan and history, so it stays
 * current as they load. Once the plan is logged there's no extra row.
 */
export function planSets(input: SetPlanInput): SetPlan {
  const { sets, drafts, previousSets, item, target, starter, settings, dpr, rule, volumeSets } =
    input;
  const skippedIndices: ReadonlySet<number> = new Set(item.skippedSetIndices ?? []);
  // Warm-up sets added from the ⋯ menu (issue #271) are planned at the
  // front. They ride on top of the working sets, as does a row switched to
  // a warm-up from its set-type menu: a 3×10 still plans three working sets.
  const warmupCount = item.warmupSets ?? 0;
  // A custom rule's rep scheme can change set counts (GZCLP's 5×3 → 6×2 →
  // 10×1), so its sets win over last time's.
  const workingTarget =
    (rule?.decision.targetSets ??
      volumeSets ??
      Math.max(target?.targetSets ?? starter?.sets ?? 0, previousSets.working.length, 1)) +
    (item.addedSets ?? 0);
  // A never-done lift's rep range (issue #992), unless the routine says:
  // PRP's own range when it runs the lift.
  const starterReps =
    starter?.reps && target?.targetRepsLow == null && target?.targetRepsHigh == null
      ? (dpr?.repRange ?? starter.reps)
      : null;
  // The routine's target weight is the starting point for an exercise with
  // no history yet (the weekly auto-increment it once drove is replaced by
  // DPR, issue #217).
  const targetWeight = target?.targetWeight == null ? null : Number(target.targetWeight);

  const loggedByIndex = new Map(sets.map((set) => [set.setIndex, set]));

  function draftFor(index: number): SessionSetDraftValues {
    return (
      drafts.get(index) ?? {
        weight: "",
        reps: "",
        rpe: "",
        kind: index < warmupCount ? "warmup" : "working",
      }
    );
  }

  // A row's kind: its logged set's, else the one picked for the row to log.
  function kindAt(index: number): string {
    return loggedByIndex.get(index)?.kind ?? draftFor(index).kind;
  }

  const lastLoggedIndex = sets.reduce((max, set) => Math.max(max, set.setIndex), -1);
  const plannedTotal = plannedSetRowCount(
    workingTarget,
    Math.max(warmupCount, lastLoggedIndex + 1),
    kindAt,
  );
  const allIndices = Array.from({ length: plannedTotal }, (_, index) => index);
  const toLog = allIndices.filter(
    (index) => !loggedByIndex.has(index) && !skippedIndices.has(index),
  );

  // "Last time" for a row is last time's set of the same kind at the same
  // position among its kind: working set 1 against working set 1, however
  // many warm-ups either workout put in front.
  const ordinals = setKindOrdinals(allIndices.map(kindAt));
  function previousFor(index: number): PreviousSet | undefined {
    const ordinal = ordinals[index];
    if (ordinal === undefined) return undefined;
    return kindAt(index) === "warmup"
      ? previousSets.warmups[ordinal]
      : previousSets.working[ordinal];
  }

  // The calibration set PRP asks for (issue #912) is the plan's top working
  // set, until one is logged today; the set menu can mark or unmark any row.
  const calibrationLogged = sets.some((set) => set.calibration === true);
  const calibrationOrdinal = calibrationLogged ? null : dprCalibrationOrdinal(dpr, workingTarget);
  function isCalibrationRow(index: number): boolean {
    const kind = kindAt(index);
    if (kind === "warmup") return false;
    const marked = drafts.get(index)?.calibration;
    if (marked !== undefined) return marked;
    return (
      kind === "working" && calibrationOrdinal !== null && ordinals[index] === calibrationOrdinal
    );
  }
  // The load and reps PRP asks for on the row, when it's the requested calibration set.
  function calibrationTargetFor(index: number) {
    if (!dpr?.calibration || !isCalibrationRow(index)) return null;
    if (ruleWeightPlaceholder(rule, draftFor(index).kind) !== null) return null;
    return dpr.calibration;
  }

  const nextIndex = toLog[0] ?? lastLoggedIndex + 1;

  // The ramp aims at the first working set's suggested weight. For a DPR
  // lift the working sets themselves build up to DPR's weight (issue #385),
  // so that's the lightest of them.
  const ramp = warmupRamp(
    parseSetDraftNumber(
      ruleWeightPlaceholder(rule, "working") ??
        dprWeightPlaceholder(dpr, "working", { ordinal: 0, count: workingTarget }) ??
        prefillWeightForSet(0, previousSets.working[0], targetWeight),
    ),
    Number(settings.defaultBarWeight) || 0,
    // The warm-ups land on the machine's own weights too (issue #852).
    dpr && typeof dpr.increment !== "number" ? dpr.increment : settings.units === "kg" ? 2.5 : 5,
  );

  // Suggested weight/reps for a not-yet-logged row (issue #159): last time's
  // numbers at this position, or the routine's target, shown only as the
  // box's placeholder. For a DPR-focused lift (issue #212), DPR's weight and
  // rep target (issue #448) replace both on working sets. A warm-up row
  // suggests its step of the ramp, or past the ramp's end, last time's
  // warm-up at the same spot.
  function suggestedWeightFor(index: number): string {
    const ordinal = ordinals[index] ?? 0;
    if (kindAt(index) === "warmup") {
      const weight = ramp[ordinal]?.weight ?? previousFor(index)?.weight;
      return weight == null ? "" : String(weight);
    }
    const calibration = calibrationTargetFor(index);
    if (calibration) return String(calibration.weight);
    return (
      ruleWeightPlaceholder(rule, draftFor(index).kind) ??
      dprWeightPlaceholder(dpr, draftFor(index).kind, { ordinal, count: workingTarget }) ??
      prefillWeightForSet(ordinal, previousFor(index), targetWeight, earlierWeightFor(index))
    );
  }
  // The weight of the working row before this one (issue #803): its logged
  // set's, else what's typed in it, else its own suggestion, so a weight
  // logged or typed today carries down rows with no history of their own.
  function earlierWeightFor(index: number): string {
    for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
      if (kindAt(earlier) === "warmup") continue;
      const logged = loggedByIndex.get(earlier);
      if (logged) return logged.weight == null ? "" : String(Number(logged.weight));
      if (skippedIndices.has(earlier)) continue;
      return carriableWeight(draftFor(earlier).weight) || suggestedWeightFor(earlier);
    }
    return "";
  }
  function suggestedRepsFor(index: number): string {
    if (kindAt(index) === "warmup") {
      return String(ramp[ordinals[index] ?? 0]?.reps ?? previousFor(index)?.reps ?? "");
    }
    const calibration = calibrationTargetFor(index);
    if (calibration) return formatRepRange(calibration.repsLow, calibration.repsHigh);
    const dprReps =
      ruleRepsPlaceholder(rule, draftFor(index).kind) ??
      dprRepsPlaceholder(dpr, draftFor(index).kind);
    if (dprReps !== null) return dprReps;
    const priorAtIndex = previousFor(index);
    if (priorAtIndex?.reps != null) return String(priorAtIndex.reps);
    if (starterReps) return formatRepRange(starterReps.low, starterReps.high);
    return target?.targetRepsLow?.toString() ?? "";
  }

  // The reps a row logs with its box left blank: what the box suggests, or
  // for a PRP or starter range ("8–12") the top of it (issues #941, #992).
  function fallbackRepsFor(index: number): number | null {
    if (kindAt(index) !== "warmup" && ruleRepsPlaceholder(rule, draftFor(index).kind) === null) {
      const calibration = calibrationTargetFor(index);
      if (calibration) return calibration.repsHigh;
      const dprReps = dprRepsFallback(dpr, draftFor(index).kind);
      if (dprReps !== null) return dprReps;
      if (starterReps && previousFor(index)?.reps == null) return starterReps.high;
    }
    return parseSetDraftNumber(suggestedRepsFor(index));
  }

  // Warm-ups show "W" and working sets are numbered from 1 after them (issue
  // #220), across logged rows followed by the planned rows still to log.
  const loggedKinds = sets.map((set) => set.kind);
  const rowLabels = setNumberLabels([
    ...loggedKinds,
    ...toLog.map((index) => draftFor(index).kind),
  ]);

  function valuesFor(index: number) {
    const draft = draftFor(index);
    return {
      weight: parseSetDraftNumber(draft.weight) ?? parseSetDraftNumber(suggestedWeightFor(index)),
      reps: parseSetDraftNumber(draft.reps) ?? fallbackRepsFor(index),
      rpe: parseSetDraftRpe(draft.rpe),
      kind: draft.kind,
      calibration: isCalibrationRow(index),
    };
  }

  function targetText(): string | null {
    if (!target && !starter) return null;
    const low = target?.targetRepsLow ?? null;
    const high = target?.targetRepsHigh ?? null;
    const reps = starterReps
      ? formatRepRange(starterReps.low, starterReps.high)
      : low !== null && high !== null
        ? formatRepRange(low, high)
        : (low ?? high);
    const planned = target?.targetSets ?? starter?.sets ?? "—";
    // "3 × 5" for a fixed rep target, like the preview (#991).
    return `${planned}${reps ? ` × ${reps}` : starter ? " sets" : " × —"}`;
  }

  return {
    workingTarget,
    targetText: targetText(),
    starterReps,
    toLog,
    nextIndex,
    lastSet: loggedByIndex.get(lastLoggedIndex),
    previous:
      (kindAt(nextIndex) === "warmup" ? undefined : previousFor(nextIndex)) ??
      previousSets.working[0],
    rowLabels,
    nextLabel:
      rowLabels[sets.length] ??
      setNumberLabels([...loggedKinds, draftFor(nextIndex).kind]).at(-1) ??
      "1",
    calibrationLogged,
    draftFor,
    kindAt,
    isCalibrationRow,
    suggestedWeightFor,
    suggestedRepsFor,

    dprSuggestsWeight(index) {
      const draft = draftFor(index);
      if (draft.weight !== "" || kindAt(index) === "warmup") return false;
      if (ruleWeightPlaceholder(rule, draft.kind) !== null) return false;
      if (calibrationTargetFor(index)) return true;
      const ordinal = ordinals[index] ?? 0;
      return dprWeightPlaceholder(dpr, draft.kind, { ordinal, count: workingTarget }) !== null;
    },

    dprSuggestsReps(index) {
      const draft = draftFor(index);
      if (draft.reps !== "" || kindAt(index) === "warmup") return false;
      if (ruleRepsPlaceholder(rule, draft.kind) !== null) return false;
      if (calibrationTargetFor(index)) return true;
      return dprRepsPlaceholder(dpr, draft.kind) !== null;
    },

    valuesFor,

    problemWith: (index, exercise) =>
      setDraftProblem(draftFor(index), valuesFor(index), {
        requiresWeight: exercise?.trackingType === "weight_reps" && kindAt(index) !== "warmup",
      }),

    remainingAfterLogging: (index) =>
      remainingPlannedSetCount(
        plannedTotal,
        0,
        new Set([...loggedByIndex.keys(), ...skippedIndices, index]),
      ),
  };
}
