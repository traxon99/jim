import { epleyRepsToFailure } from "../epley";
import type { DprCall, DprSet, RepRange } from "./decide";
import { rpeAdjustedE1rm } from "./e1rm";
import type { DprLiftCall } from "./lift-status";
import { DPR_PRESET_NAMES, type DprPresetName } from "./presets";
import { DPR_PROFILE_NAMES, type DprProfileName } from "./profile";
import { countsForDpr, dprSetRpe } from "./set-kinds";

/**
 * What PRP suggested for one lift when its set rows were prefilled (issue
 * #906), stored beside what was lifted so PRP can be measured. It is a log,
 * not an input: calls stay derived from set history (ADR-016), and nothing
 * here feeds back into `decideNextWeight`.
 */

/**
 * Bump when the engine's rules change, so old suggestions aren't scored as
 * the new engine's. 2: tier × goal progression profiles (issue #908).
 * 3: the e1RM estimate judges RPE and sizes jumps (issue #909).
 * 4: calibration sets weigh most in the estimate and the RPE bias (issue #912).
 * 5: STAY holds at the median recent weight after a lighter session (issue #938).
 * 6: a calibration set at or under PRP's weight is the session's top set (issue #962).
 */
export const DPR_ENGINE_VERSION = 6;

export interface DprSuggestion {
  call: DprCall;
  weight: number | null;
  targetReps: number | null;
  /** The RPE the working sets should stay at or under (the preset's cap). */
  rpeCap: number;
  repRange: RepRange;
  preset: DprPresetName;
  version: number;
  /** The lift's progression profile (issue #908); absent on version 1 and on lifts with no tier. */
  profile?: DprProfileName;
  /** The lift's e1RM estimate and whether it was unsure (issue #909); absent before version 3. */
  e1rm?: number;
  uncertain?: boolean;
  /** PRP asked for a calibration set (issue #912); absent before version 4 and when it didn't. */
  calibrate?: boolean;
}

const CALLS: readonly DprCall[] = [
  "increase",
  "hold",
  "deload",
  "reenter",
  "light",
  "insufficient",
];

export function dprSuggestionFrom(info: DprLiftCall, preset: DprPresetName): DprSuggestion {
  return {
    call: info.decision.call,
    weight: info.decision.weight,
    targetReps: info.decision.targetReps,
    rpeCap: info.rpeCap,
    repRange: { low: info.repRange.low, high: info.repRange.high },
    preset,
    version: DPR_ENGINE_VERSION,
    ...(info.profile ? { profile: info.profile.name } : {}),
    ...(info.e1rm !== null ? { e1rm: info.e1rm, uncertain: info.uncertain } : {}),
    ...(info.calibration ? { calibrate: true } : {}),
  };
}

function finiteOrNull(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** A stored suggestion, or null for anything else: rows from older clients carry none. */
export function parseDprSuggestion(value: unknown): DprSuggestion | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const range = raw.repRange as Record<string, unknown> | null | undefined;
  const weight = finiteOrNull(raw.weight);
  const targetReps = finiteOrNull(raw.targetReps);
  const rpeCap = finiteOrNull(raw.rpeCap);
  const version = finiteOrNull(raw.version);
  if (
    !CALLS.includes(raw.call as DprCall) ||
    weight === undefined ||
    targetReps === undefined ||
    typeof rpeCap !== "number" ||
    typeof version !== "number" ||
    !range ||
    typeof range.low !== "number" ||
    typeof range.high !== "number" ||
    !DPR_PRESET_NAMES.includes(raw.preset as DprPresetName)
  ) {
    return null;
  }
  return {
    call: raw.call as DprCall,
    weight,
    targetReps,
    rpeCap,
    repRange: { low: range.low, high: range.high },
    preset: raw.preset as DprPresetName,
    version,
    ...(DPR_PROFILE_NAMES.includes(raw.profile as DprProfileName)
      ? { profile: raw.profile as DprProfileName }
      : {}),
    ...(typeof raw.e1rm === "number" && Number.isFinite(raw.e1rm) ? { e1rm: raw.e1rm } : {}),
    ...(typeof raw.uncertain === "boolean" ? { uncertain: raw.uncertain } : {}),
    ...(raw.calibrate === true ? { calibrate: true } : {}),
  };
}

/** What a session actually did at its top weight. */
export interface LoggedTop {
  weight: number;
  /** The fewest reps among the top sets, as PRP judges a miss. */
  reps: number;
  /** The top sets' average RPE; null when any lacked one. */
  rpe: number | null;
  /** The best RPE-adjusted e1RM among the top sets; null without an RPE. */
  e1rm: number | null;
}

export function loggedTopSets(sets: readonly DprSet[]): LoggedTop | null {
  const working = sets.filter(
    (set) =>
      countsForDpr(set.kind) &&
      set.weight !== null &&
      set.reps !== null &&
      set.weight > 0 &&
      set.reps > 0,
  );
  if (working.length === 0) return null;
  const weight = Math.max(...working.map((set) => set.weight as number));
  const top = working.filter((set) => set.weight === weight);
  const rpes = top.map((set) => dprSetRpe(set));
  const rpe = rpes.every((r): r is number => r !== null)
    ? rpes.reduce((sum, r) => sum + r, 0) / rpes.length
    : null;
  const e1rm =
    rpe === null
      ? null
      : Math.max(...top.map((set) => rpeAdjustedE1rm(weight, set.reps as number, dprSetRpe(set))));
  return {
    weight,
    reps: Math.min(...top.map((set) => set.reps as number)),
    rpe,
    e1rm,
  };
}

export interface SuggestionScore {
  call: DprCall;
  suggestedWeight: number;
  targetReps: number | null;
  loggedWeight: number;
  loggedReps: number;
  loggedRpe: number | null;
  /** Logged minus suggested weight: positive means the lifter went heavier. */
  weightDelta: number;
  /** Logged minus target reps; null when the call had no rep target. */
  repsDelta: number | null;
  /**
   * The RPE the suggested weight × target reps would have been, from what the
   * session's sets say the lifter can do, minus the suggestion's RPE cap:
   * positive means the suggestion was harder than intended. Null without RPE.
   */
  rpeError: number | null;
  /** The lifter did at least what was suggested. */
  followed: boolean;
  /** A top set came in under the bottom of the rep range. */
  missed: boolean;
}

/** Scores one suggestion against what was logged; null when it suggested no weight. */
export function scoreSuggestion(
  suggestion: Pick<DprSuggestion, "call" | "weight" | "targetReps" | "rpeCap" | "repRange">,
  logged: LoggedTop,
): SuggestionScore | null {
  if (suggestion.weight === null || suggestion.weight <= 0) return null;
  const reps = suggestion.targetReps ?? suggestion.repRange.low;
  let rpeError: number | null = null;
  if (logged.e1rm !== null) {
    const predicted = 10 - (epleyRepsToFailure(logged.e1rm, suggestion.weight) - reps);
    rpeError = Math.round((predicted - suggestion.rpeCap) * 10) / 10;
  }
  return {
    call: suggestion.call,
    suggestedWeight: suggestion.weight,
    targetReps: suggestion.targetReps,
    loggedWeight: logged.weight,
    loggedReps: logged.reps,
    loggedRpe: logged.rpe,
    weightDelta: Math.round((logged.weight - suggestion.weight) * 100) / 100,
    repsDelta: suggestion.targetReps === null ? null : logged.reps - suggestion.targetReps,
    rpeError,
    followed: logged.weight >= suggestion.weight,
    missed: logged.reps < suggestion.repRange.low,
  };
}

export interface BacktestSummary {
  /** Suggestions scored. */
  count: number;
  meanAbsWeightError: number | null;
  /** Share (0–1) whose logged weight landed within one step of the suggestion. */
  withinOneStep: number | null;
  meanAbsRepsError: number | null;
  /** Mean signed RPE error (positive = suggestions ran harder than intended). */
  meanRpeError: number | null;
  meanAbsRpeError: number | null;
  /** UP calls, those the lifter followed (lifted at least the suggestion), and those followed by a miss. */
  upCalls: number;
  upFollowed: number;
  upMissed: number;
  /** Share (0–1) of followed UP calls whose top set missed the range; null with none followed. */
  upMissRate: number | null;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function round(value: number | null, places = 3): number | null {
  if (value === null) return null;
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

/** Summarizes scores; `increment` is the lift's smallest loadable step, per score. */
export function summarizeScores(
  scores: readonly { score: SuggestionScore; increment: number }[],
): BacktestSummary {
  const abs = (n: number) => Math.abs(n);
  const ups = scores.filter(({ score }) => score.call === "increase");
  const followed = ups.filter(({ score }) => score.followed);
  const missed = followed.filter(({ score }) => score.missed);
  const rpe = scores.flatMap(({ score }) => (score.rpeError === null ? [] : [score.rpeError]));
  const within = scores.filter(({ score, increment }) => abs(score.weightDelta) <= increment);
  return {
    count: scores.length,
    meanAbsWeightError: round(mean(scores.map(({ score }) => abs(score.weightDelta)))),
    withinOneStep: scores.length === 0 ? null : round(within.length / scores.length),
    meanAbsRepsError: round(
      mean(scores.flatMap(({ score }) => (score.repsDelta === null ? [] : [abs(score.repsDelta)]))),
    ),
    meanRpeError: round(mean(rpe)),
    meanAbsRpeError: round(mean(rpe.map(abs))),
    upCalls: ups.length,
    upFollowed: followed.length,
    upMissed: missed.length,
    upMissRate: followed.length === 0 ? null : round(missed.length / followed.length),
  };
}
