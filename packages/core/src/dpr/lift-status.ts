import { predictOneRepMax } from "../history/predicted-one-rep-max";
import {
  type InjuryLimit,
  type InjuryPrpEffect,
  applyInjuryEffect,
  applyInjuryLimit,
} from "../injuries/effects";
import { dayKeyNoon } from "../sick-days";
import { type CalibrationRequest, calibrationRequest } from "./calibration";
import {
  type DprDecision,
  type RepRange,
  type SessionIntensity,
  decideNextWeight,
  decisionLog,
  resolveRepRange,
  sessionsForKey,
} from "./decide";
import { rpeAdjustedE1rm } from "./e1rm";
import {
  type IncrementOverrides,
  type LoadStep,
  nearestPin,
  roundToIncrement,
} from "./equipment-increments";
import {
  E1RM_FILTER_TUNING,
  type E1rmBand,
  e1rmTargetWeight,
  learnRpeBias,
  runE1rmFilter,
} from "./estimate";
import { type ExperienceLevel, type OnTrackStatus, layoffDays, onTrackStatus } from "./goal";
import { HELD_RPE_CAP, applyHeld } from "./held";
import { applyIntensity } from "./intensity";
import { type LoadStepSource, type MachineSteps, liftLoadStep } from "./machine-steps";
import { PLATEAU_TUNING } from "./plateau";
import { DELOAD_RPE_CAP, DPR_PRESETS, type DprPresetName } from "./presets";
import { type DprProfile, loadTargetReps, profileForLift, profilePreset } from "./profile";
import { countsForDpr, dprSetRpe } from "./set-kinds";
import { type DprSnapshot, e1rmSeries, predictionSetsFromHistory } from "./snapshot";
import { currentTempo, tempoKey, tempoSeedWeight } from "./tempo";

/**
 * Per-lift DPR status shared by the web app and the MCP server (issues
 * #212–#215, #218), so both show the same call, goal status, log and recap
 * from the same history.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const DPR_DELOAD_WEEK_DAYS = 7;

export interface DprUserSettings {
  units: "lb" | "kg";
  aggressiveness: DprPresetName;
  increments: IncrementOverrides;
  defaultRange: RepRange;
  /** The user's plate sizes, so barbell steps stay loadable (issue #496). */
  plates?: readonly (number | string)[];
  /** The user's corrections to learned machine steps (issue #852). */
  machineSteps?: MachineSteps | null;
  /** The lifter's level, for the e1RM estimate's expected gain (issue #909). */
  experience?: ExperienceLevel | null;
}

export interface DprBlockInfo {
  startedAt: Date;
  weeks: number;
  endsAt: Date;
  status: "active" | "deload" | "completed";
  /** A rolling phase (issue #917): no planned end, a forecast goal. Absent on older rows: a fixed block. */
  rolling?: boolean | null;
  /** The block's level, for a phase's expected rate; absent, intermediate. */
  experience?: ExperienceLevel;
}

export interface DprLiftGoal {
  baselineE1rm: number | null;
  goalE1rm: number | null;
}

export interface DprLiftCall {
  exerciseId: string;
  decision: DprDecision;
  repRange: RepRange;
  /** The tempo the call's history is keyed on (issue #916); null for none. */
  tempo?: string | null;
  increment: LoadStep;
  /** Where the step came from, and the gym it's for (issue #852). */
  incrementSource?: LoadStepSource;
  gymId?: string | null;
  /** The RPE the lift's working sets should stay at or under to count toward UP (the preset's cap). */
  rpeCap: number;
  /** Held by this week's rotation (issue #911): STAY at the same weight, never UP. */
  held?: boolean;
  /** A deload week (issue #915): the same load, about 40% fewer sets (`deloadSets`). */
  deloadWeek?: boolean;
  /** The progression profile the call was made on (issue #908); null or absent runs the v1 rules. */
  profile?: DprProfile | null;
  /**
   * The lift's personal e1RM estimate at the call's tempo, its 80% band, and
   * whether the band is too wide to trust (issue #909). Null with no history.
   */
  e1rm: number | null;
  e1rmBand: E1rmBand | null;
  uncertain: boolean;
  /**
   * The calibration set PRP asks for today (issue #912): the top set at a
   * prescribed load for a few reps near failure. Null when PRP is sure enough.
   */
  calibration?: CalibrationRequest | null;
  /** The plateau rung the call runs on (issue #914), or null. */
  plateau?: DprPlateauCall | null;
}

/**
 * What a running plateau rung (issue #914) changes about a lift's call: its
 * rep range or tempo, or, for a variant, the lift whose e1RM seeds it.
 * `returning`: the rung just ended, so the first sessions back calibrate.
 */
export interface DprPlateauCall {
  repRange?: RepRange | null;
  tempo?: string | null;
  /** The variant stands in for this lift; its e1RM seeds the variant's first session. */
  seedFrom?: string | null;
  returning?: boolean;
}

/**
 * The first weight at a rung's new key (issue #914): the lift's own e1RM at
 * the new range or tempo, or a share of the original's for a variant.
 */
function plateauSeedWeight(input: {
  snapshot: DprSnapshot;
  exerciseId: string;
  plateau: DprPlateauCall;
  repRange: RepRange;
  tempo: string | null;
  reps: number;
  rpeCap: number;
  increment: LoadStep;
  settings: DprUserSettings;
  now: Date;
}): number | null {
  const source = input.plateau.seedFrom ?? input.exerciseId;
  const bias = snapshotRpeBias(input.snapshot);
  const { estimate } = runE1rmFilter(liftEstimateSessions(input.snapshot, source), {
    now: input.now,
    experience: input.settings.experience,
    rpeBias: bias,
    repRange: input.repRange,
    tempo: input.tempo,
  });
  if (!estimate) return null;
  const e1rm = estimate.e1rm * (input.plateau.seedFrom ? PLATEAU_TUNING.variantSeedShare : 1);
  const weight = roundToIncrement(
    e1rmTargetWeight(e1rm, input.reps, input.rpeCap, bias),
    input.increment,
    "down",
  );
  return weight > 0 ? weight : null;
}

/** Every session of a lift, keyed on its rep range and tempo, for the e1RM estimate (issue #909). */
export function liftEstimateSessions(snapshot: DprSnapshot, exerciseId: string) {
  return snapshot.history
    .filter((entry) => entry.exerciseId === exerciseId)
    .map((entry) => ({ ...entry, tempo: entry.tempo ?? null }));
}

const rpeBiasCache = new WeakMap<object, number>();

/** The lifter's RPE bias from every lift in the snapshot (issue #909), once per history. */
export function snapshotRpeBias(snapshot: Pick<DprSnapshot, "history">): number {
  const cached = rpeBiasCache.get(snapshot.history);
  if (cached !== undefined) return cached;
  const bias = learnRpeBias(snapshot.history);
  rpeBiasCache.set(snapshot.history, bias);
  return bias;
}

/** The block DPR is running now (active or in its deload week); newest started wins. */
export function currentBlockOf<T extends DprBlockInfo & { deletedAt: Date | null }>(
  blocks: readonly T[],
): T | null {
  return (
    blocks
      .filter((block) => !block.deletedAt && block.status !== "completed")
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null
  );
}

/** The block's own deload week after its end (issue #215), as started from the recap. */
export function isDeloadWeek(block: DprBlockInfo | null, now: Date): boolean {
  return block?.status === "deload" && now < block.endsAt;
}

export function callForLift(input: {
  snapshot: DprSnapshot;
  exerciseId: string;
  equipment: string | null | undefined;
  settings: DprUserSettings;
  target?: { targetRepsLow: number | null; targetRepsHigh: number | null } | null;
  /**
   * The tempo the lift will be done at (issue #916): the routine lift's, null
   * for none. Left out, it is the lift's current routine tempo, else the one
   * it was last done at.
   */
  tempo?: string | null;
  /** Where the lift will be done, for its machine's step (issue #852). Left out, where it was last done. */
  gymId?: string | null;
  fallbackWeight?: number | null;
  block?: DprBlockInfo | null;
  /** The session's "how hard today?" pick (issue #235); ignored in a deload week. */
  intensity?: SessionIntensity | null;
  /** An injury's pull on the lift (issue #627); it still applies in a deload week. */
  injuryEffect?: InjuryPrpEffect | null;
  /** Exercise rules' weight cap and rep range (issue #724); held in a deload week too. */
  injuryLimit?: InjuryLimit | null;
  /** This week's rotation holds the lift (issue #911); ignored in a deload week. */
  held?: boolean;
  /**
   * This week is a deload week mid-block, scheduled or called by fatigue
   * (`blockDeloads`, issue #915). The block's own deload week counts either way.
   */
  deloadWeek?: boolean;
  /**
   * The lift is back from an injury and the rotation holds it until it is
   * calibrated (rotation reason "returning", issue #912).
   */
  returning?: boolean;
  /** A running plateau rung's changes, or one just ended (issue #914). */
  plateau?: DprPlateauCall | null;
  now: Date;
}): DprLiftCall {
  const { snapshot, exerciseId, settings, now } = input;
  const plateau = input.plateau ?? null;
  const profile = profileForLift(snapshot.profiles, exerciseId);
  const repRange =
    plateau?.repRange ??
    resolveRepRange(
      exerciseId,
      input.target ?? null,
      snapshot.routineRanges,
      profile?.repRange ?? settings.defaultRange,
    );
  const machine = liftLoadStep({
    ...settings,
    history: snapshot.history,
    exerciseId,
    equipment: input.equipment,
    gymId: input.gymId,
  });
  const increment = machine.loadStep;
  const basePreset = DPR_PRESETS[settings.aggressiveness];
  const preset = profile ? profilePreset(profile, basePreset) : basePreset;
  const tempo = plateau?.tempo
    ? tempoKey(plateau.tempo)
    : input.tempo === undefined
      ? currentTempo(snapshot, exerciseId)
      : tempoKey(input.tempo);
  const sessions = sessionsForKey(snapshot.history, exerciseId, repRange, tempo);
  // A tempo with no history yet starts a fresh comparison seeded from the
  // lift's e1RM at its other tempo (issue #916), like a new rep range.
  const loadFirst = profile?.mode === "load";
  const startReps = loadFirst ? loadTargetReps(repRange) : repRange.low;
  const seed =
    sessions.length === 0
      ? ((plateau?.seedFrom
          ? null
          : tempoSeedWeight({
              history: snapshot.history,
              exerciseId,
              repRange,
              tempo,
              repsToFailure: startReps + (10 - preset.rpeCap),
              increment,
            })) ??
        // A plateau rung's new range, tempo or variant starts from the e1RM (issue #914).
        (plateau
          ? plateauSeedWeight({
              snapshot,
              exerciseId,
              plateau,
              repRange,
              tempo,
              reps: startReps,
              rpeCap: preset.rpeCap,
              increment,
              settings,
              now,
            })
          : null))
      : null;
  let decision = decideNextWeight({
    sessions,
    repRange,
    preset: basePreset,
    increment,
    now,
    fallbackWeight: seed ?? input.fallbackWeight ?? null,
    profile,
    // The estimate reads every rep range and tempo the lift was done at (issue #909).
    estimateSessions: liftEstimateSessions(snapshot, exerciseId),
    tempo,
    experience: settings.experience,
    rpeBias: snapshotRpeBias(snapshot),
    injured: input.injuryEffect != null,
  });
  const estimate = decision.estimate ?? null;
  const deloadWeek = input.deloadWeek === true || isDeloadWeek(input.block ?? null, now);

  if (deloadWeek) {
    // A deload week keeps the load and cuts the sets (issue #915): STAY,
    // never UP, and a miss-driven DOWN or an EASE keeps its lighter weight.
    const from = decision.previousWeight ?? decision.weight;
    const lighter = decision.call === "deload" || decision.call === "reenter";
    decision = {
      ...decision,
      call: lighter ? "deload" : "hold",
      weight: lighter ? decision.weight : from,
      previousWeight: from,
      targetReps: repRange.low,
      reason: "Deload week",
      streak: 0,
    };
  } else {
    if (input.held) decision = applyHeld(decision, repRange);
    decision = applyIntensity(decision, input.intensity, increment);
  }
  decision = onMachinePins(decision, increment);
  decision = applyInjuryEffect(decision, input.injuryEffect, increment);
  decision = applyInjuryLimit(decision, input.injuryLimit, increment);
  const held = input.held === true && decision.call === "hold" && !deloadWeek;
  // No hard set on a deload week or on a lift an injury still pulls on or caps.
  const calibration =
    deloadWeek || input.injuryEffect != null || input.injuryLimit != null
      ? null
      : calibrationRequest({
          decision: { call: decision.call, estimate },
          repRange,
          tier: snapshot.profiles?.tiers[exerciseId] ?? null,
          equipment: input.equipment,
          increment,
          rpeBias: snapshotRpeBias(snapshot),
          returning: input.returning === true || plateau?.returning === true,
          pushed: input.held !== true,
          now,
        });
  return {
    exerciseId,
    decision,
    repRange,
    tempo,
    increment,
    incrementSource: machine.source,
    gymId: machine.gymId,
    rpeCap: deloadWeek
      ? Math.min(preset.rpeCap, DELOAD_RPE_CAP)
      : held
        ? Math.min(preset.rpeCap, HELD_RPE_CAP)
        : preset.rpeCap,
    held,
    deloadWeek,
    profile,
    e1rm: estimate?.e1rm ?? null,
    e1rmBand: estimate?.band ?? null,
    uncertain: estimate?.uncertain ?? true,
    calibration,
    plateau,
  };
}

/**
 * A call that repeats a weight (STAY, a maintain day, a deload week) moved to
 * this machine's nearest pin (issue #852): the weight may have been lifted at
 * another gym, or before the lifter corrected the step.
 */
function onMachinePins(decision: DprDecision, increment: LoadStep): DprDecision {
  if (decision.weight === null) return decision;
  const weight = nearestPin(decision.weight, increment);
  if (weight === decision.weight) return decision;
  return {
    ...decision,
    weight,
    reason: `Last at ${decision.weight} — ${weight} is this machine's nearest weight`,
  };
}

/**
 * When the block really ends: its planned end pushed back by any layoffs
 * inside it (a 14+ day gap between sessions of its focused lifts) and by
 * its sick days (issue #779).
 */
export function blockEffectiveEnd(
  block: DprBlockInfo,
  snapshot: DprSnapshot,
  exerciseIds: readonly string[],
  now: Date,
): Date {
  if (block.status === "deload") return block.endsAt;
  const ids = new Set(exerciseIds);
  const dates = snapshot.history.filter((h) => ids.has(h.exerciseId)).map((h) => h.date);
  const until = now < block.endsAt ? now : block.endsAt;
  const sick = (snapshot.sickDays ?? []).map(dayKeyNoon);
  return new Date(
    block.endsAt.getTime() + layoffDays(dates, block.startedAt, until, sick) * DAY_MS,
  );
}

/** An active block past its (layoff-shifted) end is waiting on its recap. */
export function blockHasEnded(
  block: DprBlockInfo,
  snapshot: DprSnapshot,
  exerciseIds: readonly string[],
  now: Date,
): boolean {
  return block.status === "active" && now >= blockEffectiveEnd(block, snapshot, exerciseIds, now);
}

export interface DprLiftProgress {
  /** Best of the latest 3 in-block e1RMs; the baseline before any. */
  currentE1rm: number | null;
  status: OnTrackStatus | null;
}

function recentBest(points: readonly { e1rm: number }[]): number | null {
  const latest = points.slice(-3);
  return latest.length === 0 ? null : Math.max(...latest.map((p) => p.e1rm));
}

export function liftProgress(
  snapshot: DprSnapshot,
  exerciseId: string,
  block: DprBlockInfo,
  goal: DprLiftGoal,
  now: Date,
): DprLiftProgress {
  const series = e1rmSeries(snapshot.history, exerciseId);
  const inBlock = series.filter((p) => p.date >= block.startedAt && p.date <= now);
  const currentE1rm = recentBest(inBlock) ?? goal.baselineE1rm;
  if (goal.baselineE1rm === null || goal.goalE1rm === null) return { currentE1rm, status: null };
  // A rolling phase (issue #917) has no end to aim at: it is judged against a
  // line from the baseline at the estimate's expected weekly rate.
  const rollingWeeks = Math.max(
    12,
    Math.ceil((now.getTime() - block.startedAt.getTime()) / (7 * DAY_MS)) + 1,
  );
  const rate =
    E1RM_FILTER_TUNING.weeklyRate[block.experience ?? "intermediate"] ??
    E1RM_FILTER_TUNING.weeklyRate.intermediate;
  return {
    currentE1rm,
    status: onTrackStatus(
      block.rolling === true
        ? {
            startDate: block.startedAt,
            weeks: rollingWeeks,
            baselineE1rm: goal.baselineE1rm,
            goalE1rm: goal.baselineE1rm * (1 + rate * rollingWeeks),
          }
        : {
            startDate: block.startedAt,
            weeks: block.weeks,
            baselineE1rm: goal.baselineE1rm,
            goalE1rm: goal.goalE1rm,
          },
      series,
      now,
      (snapshot.sickDays ?? []).map(dayKeyNoon),
    ),
  };
}

export interface DprLogEntry {
  sessionDate: Date;
  repRange: RepRange;
  /** The tempo the session was done at (issue #916); null for none. */
  tempo: string | null;
  decision: DprDecision;
}

/**
 * The replayed call after each session of a lift, across every rep range it
 * was trained at, newest first. Derived, never stored.
 */
export function liftDecisionLog(input: {
  snapshot: DprSnapshot;
  exerciseId: string;
  equipment: string | null | undefined;
  settings: DprUserSettings;
  gymId?: string | null;
  now: Date;
}): DprLogEntry[] {
  const { snapshot, exerciseId, settings, now } = input;
  const increment = liftLoadStep({
    ...settings,
    history: snapshot.history,
    exerciseId,
    equipment: input.equipment,
    gymId: input.gymId,
  }).loadStep;
  const keys = new Map<string, { range: RepRange; tempo: string | null }>();
  for (const entry of snapshot.history) {
    if (entry.exerciseId !== exerciseId) continue;
    const tempo = tempoKey(entry.tempo);
    keys.set(`${entry.repRange.low}-${entry.repRange.high}@${tempo ?? ""}`, {
      range: entry.repRange,
      tempo,
    });
  }
  const entries: DprLogEntry[] = [];
  for (const { range: repRange, tempo } of keys.values()) {
    for (const logged of decisionLog(
      sessionsForKey(snapshot.history, exerciseId, repRange, tempo),
      {
        repRange,
        preset: DPR_PRESETS[settings.aggressiveness],
        increment,
        now,
        profile: profileForLift(snapshot.profiles, exerciseId),
        estimateSessions: liftEstimateSessions(snapshot, exerciseId),
        tempo,
        experience: settings.experience,
        rpeBias: snapshotRpeBias(snapshot),
      },
    )) {
      entries.push({ ...logged, repRange, tempo });
    }
  }
  return entries.sort((a, b) => b.sessionDate.getTime() - a.sessionDate.getTime());
}

/** The rep ranges a lift has been trained at, most-used first. */
export function liftRepRanges(snapshot: DprSnapshot, exerciseId: string): RepRange[] {
  const counts = new Map<string, { range: RepRange; count: number }>();
  for (const entry of snapshot.history) {
    if (entry.exerciseId !== exerciseId) continue;
    const key = `${entry.repRange.low}-${entry.repRange.high}`;
    const current = counts.get(key) ?? { range: entry.repRange, count: 0 };
    current.count++;
    counts.set(key, current);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).map((c) => c.range);
}

export interface DprBestSet {
  date: Date;
  weight: number;
  reps: number;
  rpe: number | null;
  e1rm: number;
}

export interface DprLiftRecap {
  exerciseId: string;
  baselineE1rm: number | null;
  finalE1rm: number | null;
  /** Fraction, e.g. 0.062 for +6.2%. */
  change: number | null;
  goalE1rm: number | null;
  hitGoal: boolean | null;
  bestSet: DprBestSet | null;
  /** Predicted 1RM at the block's end, from the lift's whole history (issue #713). */
  predictedE1rm: number | null;
}

/** Block-end numbers for one lift (issue #215). */
export function liftRecap(
  snapshot: DprSnapshot,
  exerciseId: string,
  block: DprBlockInfo,
  goal: DprLiftGoal,
  end: Date,
): DprLiftRecap {
  const inBlock = (date: Date) => date >= block.startedAt && date <= end;
  const series = e1rmSeries(snapshot.history, exerciseId).filter((p) => inBlock(p.date));
  const finalE1rm = recentBest(series);

  let bestSet: DprBestSet | null = null;
  for (const entry of snapshot.history) {
    if (entry.exerciseId !== exerciseId || !inBlock(entry.date)) continue;
    for (const set of entry.sets) {
      if (!countsForDpr(set.kind) || !set.weight || !set.reps) continue;
      const rpe = dprSetRpe(set);
      const e1rm = rpeAdjustedE1rm(set.weight, set.reps, rpe);
      if (!bestSet || e1rm > bestSet.e1rm) {
        bestSet = { date: entry.date, weight: set.weight, reps: set.reps, rpe, e1rm };
      }
    }
  }

  const { baselineE1rm, goalE1rm } = goal;
  return {
    exerciseId,
    baselineE1rm,
    finalE1rm,
    change:
      baselineE1rm && finalE1rm !== null
        ? Math.round(((finalE1rm - baselineE1rm) / baselineE1rm) * 1000) / 1000
        : null,
    goalE1rm,
    hitGoal: goalE1rm === null || finalE1rm === null ? null : finalE1rm >= goalE1rm,
    bestSet,
    predictedE1rm:
      predictOneRepMax(predictionSetsFromHistory(snapshot.history, exerciseId), end)?.value ?? null,
  };
}

export interface DprBlockRecapSummary {
  goalsHit: number;
  goalsSet: number;
  /** Mean change across lifts with one, or null. */
  averageChange: number | null;
}

export function blockRecapSummary(recaps: readonly DprLiftRecap[]): DprBlockRecapSummary {
  const withGoal = recaps.filter((r) => r.hitGoal !== null);
  const changes = recaps.flatMap((r) => (r.change === null ? [] : [r.change]));
  return {
    goalsHit: withGoal.filter((r) => r.hitGoal).length,
    goalsSet: withGoal.length,
    averageChange:
      changes.length === 0
        ? null
        : Math.round((changes.reduce((a, b) => a + b, 0) / changes.length) * 1000) / 1000,
  };
}

/** Next block's baselines are the finished block's final e1RMs (issue #215). */
export function nextBlockBaselines(recaps: readonly DprLiftRecap[]): Map<string, number> {
  const baselines = new Map<string, number>();
  for (const recap of recaps) {
    const value = recap.finalE1rm ?? recap.baselineE1rm;
    if (value !== null) baselines.set(recap.exerciseId, value);
  }
  return baselines;
}
