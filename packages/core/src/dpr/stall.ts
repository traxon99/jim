import type { EstimateStep } from "./estimate";
import { E1RM_FILTER_TUNING, runE1rmFilter } from "./estimate";
import type { ExperienceLevel } from "./goal";
import { type DprUserSettings, snapshotRpeBias } from "./lift-status";
import { profileForLift } from "./profile";
import { type DprRotation, rotationWeekOf } from "./rotation";
import type { DprSnapshot } from "./snapshot";

/**
 * Stall and fatigue detection (PRP v2, issue #913), read off the e1RM
 * filter's steps (`runE1rmFilter`) rather than a model of its own.
 *
 * - **Stall:** over the lift's recent exposures (≥3, spanning ≥2 weeks) the
 *   measured e1RM is flat or falling against the expected weekly rate for the
 *   lifter's level, the newer half of them did no better than the older, and
 *   RPE held steady. It is falling when the newer half did worse.
 * - **Fatigue:** at a fixed load, the reps the lifter had in them (reps plus
 *   reps in reserve) fell by ≥1 over the last 2–3 exposures: RPE up a point
 *   for the same reps. Or several lifts stalled together.
 *
 * A fatigued lift is never also stalled: fatigue calls for a deload (#915),
 * a stall for the next plateau-ladder rung (#914). Light days, injured
 * sessions (marked light) and calibration sets don't count, and a layoff
 * starts the comparison over. Derived from set history only (ADR-016).
 */

export const STALL_TUNING = {
  /** The window: every exposure in this many days back from the newest… */
  windowDays: 21,
  /** …and at least this many exposures… */
  minExposures: 3,
  /** …with at least this many on weeks the rotation pushed the lift… */
  minPushedExposures: 2,
  /** …reaching back at most this far. */
  maxLookbackDays: 56,
  /** The window has to span at least this long. */
  minSpanDays: 14,
  /** A gap this long between sessions (or since the last) is a layoff: start over. */
  layoffDays: 21,
  /** Flat: the trend is under this share of the expected weekly rate. */
  flatShare: 0.25,
  /** Flat: the newer half of the window beat the older by less than this; falling: lost more. */
  newHighTolerance: 0.01,
  /** Stable RPE: the newer half's average RPE is up by less than this. */
  rpeRise: 1,
  /** Fatigue at a fixed load is judged over at most this many exposures… */
  fatigueExposures: 3,
  /** …and fires when the reps in the lifter fell by at least this. */
  fatigueReps: 1,
  /** The lifter is fatigued when this many lifts are… */
  fatiguedLifts: 2,
  /** …or when this many lifts, and this share of the lifts judged, stall together. */
  stalledTogether: 3,
  stalledTogetherShare: 0.5,
} as const;

/** Why a lift is stalled or fatigued. */
export type LiftStallReason =
  /** Stalled: the e1RM is flat against the expected rate. */
  | "flat"
  /** Stalled: the e1RM fell. */
  | "falling"
  /** Fatigued: RPE rose at a fixed load. */
  | "rpe_drift"
  /** Fatigued: stalled along with several other lifts. */
  | "many_stalled";

export interface LiftStallSignal {
  stalled: boolean;
  fatigued: boolean;
  reason: LiftStallReason | null;
  /** The stall test had enough recent history to judge. */
  assessed: boolean;
  /** Exposures in the window, and the first one's date. */
  exposures: number;
  since: Date | null;
  /** The e1RM's trend over the window and the rate expected, per week (0.01 = 1%). */
  weeklyRate: { observed: number; expected: number } | null;
  /** Reps lost at the newest session's load over the last 2–3 exposures; null when not comparable. */
  repsLost: number | null;
}

export interface StallOptions {
  now: Date;
  experience?: ExperienceLevel | null;
  /** Whether the rotation pushed the lift on a date; absent, every session was pushed. */
  pushed?: ((date: Date) => boolean) | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_DAYS = 7;

const NO_SIGNAL: LiftStallSignal = {
  stalled: false,
  fatigued: false,
  reason: null,
  assessed: false,
  exposures: 0,
  since: null,
  weeklyRate: null,
  repsLost: null,
};

function daysBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / DAY_MS;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Least-squares slope of the measured e1RM, as a share of its mean, per week. */
function weeklyTrend(window: readonly EstimateStep[]): number {
  const t0 = window[0]?.date ?? new Date(0);
  const xs = window.map((step) => daysBetween(t0, step.date) / WEEK_DAYS);
  const ys = window.map((step) => step.measured);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  xs.forEach((x, i) => {
    sxy += (x - mx) * ((ys[i] as number) - my);
    sxx += (x - mx) ** 2;
  });
  return sxx === 0 || my === 0 ? 0 : sxy / sxx / my;
}

/** The newer half's average RPE less the older half's; null without two RPEs a half. */
function rpeRise(window: readonly EstimateStep[]): number | null {
  const half = Math.floor(window.length / 2);
  const rpes = (steps: readonly EstimateStep[]) =>
    steps.flatMap((step) => (step.judgedRpe === null ? [] : [step.judgedRpe]));
  const older = rpes(window.slice(0, half));
  const newer = rpes(window.slice(window.length - half));
  if (older.length < 2 || newer.length < 2) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return mean(newer) - mean(older);
}

/**
 * Reps lost at the newest session's load: the newest exposures in a row at
 * that weight and key (2–3 of them), each with an RPE, first against last.
 */
function repsLostAtLoad(run: readonly EstimateStep[]): number | null {
  const tune = STALL_TUNING;
  const newest = run.at(-1);
  if (!newest) return null;
  const same: EstimateStep[] = [];
  for (let i = run.length - 1; i >= 0 && same.length < tune.fatigueExposures; i--) {
    const step = run[i] as EstimateStep;
    if (step.weight !== newest.weight || step.key !== newest.key) break;
    if (step.calibrated || step.loggedRpe === null) break;
    same.unshift(step);
  }
  const first = same[0];
  if (same.length < 2 || !first) return null;
  const inThem = (step: EstimateStep) => step.reps + 10 - (step.loggedRpe as number);
  return Math.round((inThem(first) - inThem(newest)) * 10) / 10;
}

/** One lift's stall and fatigue signal from its e1RM filter steps. */
export function detectLiftStall(
  steps: readonly EstimateStep[],
  options: StallOptions,
): LiftStallSignal {
  const tune = STALL_TUNING;
  const usable = steps
    .filter((step) => !step.light && step.date <= options.now)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const newest = usable.at(-1);
  if (!newest || daysBetween(newest.date, options.now) > tune.layoffDays) return NO_SIGNAL;

  // Only what came after the last layoff is compared.
  let start = usable.length - 1;
  while (
    start > 0 &&
    daysBetween((usable[start - 1] as EstimateStep).date, (usable[start] as EstimateStep).date) <=
      tune.layoffDays
  ) {
    start--;
  }
  const run = usable.slice(start);
  const pushed = options.pushed ?? (() => true);

  const repsLost = repsLostAtLoad(run);
  const fatigued = repsLost !== null && repsLost >= tune.fatigueReps;

  // The window: the last three weeks, reaching back for enough (pushed) exposures.
  const window: EstimateStep[] = [];
  let pushedCount = 0;
  for (let i = run.length - 1; i >= 0; i--) {
    const step = run[i] as EstimateStep;
    const age = daysBetween(step.date, newest.date);
    const wanted =
      age <= tune.windowDays ||
      window.length < tune.minExposures ||
      pushedCount < tune.minPushedExposures;
    if (!wanted || age > tune.maxLookbackDays) break;
    window.unshift(step);
    if (pushed(step.date)) pushedCount++;
  }
  const first = window[0] as EstimateStep;
  const spanDays = daysBetween(first.date, newest.date);
  const assessed =
    window.length >= tune.minExposures &&
    pushedCount >= tune.minPushedExposures &&
    spanDays >= tune.minSpanDays;

  const signal: LiftStallSignal = {
    ...NO_SIGNAL,
    fatigued,
    reason: fatigued ? "rpe_drift" : null,
    assessed,
    exposures: window.length,
    since: first.date,
    repsLost,
  };
  if (!assessed) return signal;

  // Held weeks aren't meant to gain: expect the rate only for the pushed share.
  const rate = E1RM_FILTER_TUNING.weeklyRate[options.experience ?? "intermediate"] ?? 0;
  const expected = (rate * pushedCount) / window.length;
  const observed = weeklyTrend(window);
  signal.weeklyRate = { observed: round4(observed), expected: round4(expected) };
  if (fatigued) return signal;

  // The newer half no better than the older.
  const half = Math.floor(window.length / 2);
  const mean = (xs: readonly EstimateStep[]) =>
    xs.reduce((sum, step) => sum + step.measured, 0) / xs.length;
  const older = mean(window.slice(0, half));
  const newer = mean(window.slice(window.length - half));
  const flat =
    observed <= expected * tune.flatShare && newer <= older * (1 + tune.newHighTolerance);
  const rise = rpeRise(window);
  if (!flat || (rise !== null && rise >= tune.rpeRise)) return signal;
  return {
    ...signal,
    stalled: true,
    reason: newer < older * (1 - tune.newHighTolerance) ? "falling" : "flat",
  };
}

/** The lifter-level fatigue flag (issue #913). */
export interface DprFatigue {
  fatigue: boolean;
  reason: "lifts_fatigued" | "many_stalled" | null;
  fatiguedLifts: number;
  stalledLifts: number;
}

/**
 * The lifter-level flag from every lift's signal: fatigued when two or more
 * lifts are, or when several stall together (three or more, and half of the
 * lifts judged), which turns those stalls into fatigue.
 */
export function detectFatigue(signals: ReadonlyMap<string, LiftStallSignal>): {
  fatigue: DprFatigue;
  lifts: Map<string, LiftStallSignal>;
} {
  const tune = STALL_TUNING;
  const all = [...signals.values()];
  const stalled = all.filter((signal) => signal.stalled).length;
  const assessed = all.filter((signal) => signal.assessed).length;
  const together =
    stalled >= tune.stalledTogether && stalled >= assessed * tune.stalledTogetherShare;
  const lifts = new Map(
    [...signals].map(([id, signal]) => [
      id,
      together && signal.stalled
        ? { ...signal, stalled: false, fatigued: true, reason: "many_stalled" as const }
        : signal,
    ]),
  );
  const fatiguedLifts = [...lifts.values()].filter((signal) => signal.fatigued).length;
  const fatigue = together || fatiguedLifts >= tune.fatiguedLifts;
  return {
    fatigue: {
      fatigue,
      reason: together ? "many_stalled" : fatigue ? "lifts_fatigued" : null,
      fatiguedLifts,
      stalledLifts: [...lifts.values()].filter((signal) => signal.stalled).length,
    },
    lifts,
  };
}

/** A lift's rotation history, so held weeks aren't judged as stalls. */
export interface StallRotation {
  /** The weeks (YYYY-MM-DD, their first day) the rotation pushed the lift. */
  pushedWeeks: readonly string[];
  /** Sessions before this (the block's start) count as pushed. */
  since: Date;
  weekOf: (date: Date) => string;
}

/**
 * One lift's signal from the PRP snapshot, with the same filter inputs the
 * call uses (level, RPE bias, the profile's top-set rule).
 */
export function liftStallSignal(input: {
  snapshot: DprSnapshot;
  exerciseId: string;
  settings: Pick<DprUserSettings, "experience">;
  /** Absent or null: the lift isn't rotating, so every week pushes it. */
  rotation?: StallRotation | null;
  now: Date;
}): LiftStallSignal {
  const { snapshot, exerciseId, now } = input;
  const profile = profileForLift(snapshot.profiles, exerciseId);
  const { steps } = runE1rmFilter(
    snapshot.history
      .filter((entry) => entry.exerciseId === exerciseId)
      .map((entry) => ({ ...entry, tempo: entry.tempo ?? null })),
    {
      now,
      experience: input.settings.experience,
      rpeBias: snapshotRpeBias(snapshot),
      topSetOnly: profile ? profile.backoffPct !== null : false,
    },
  );
  const rotation = input.rotation;
  const weeks = rotation ? new Set(rotation.pushedWeeks) : null;
  return detectLiftStall(steps, {
    now,
    experience: input.settings.experience,
    pushed:
      rotation && weeks
        ? (date) => date < rotation.since || weeks.has(rotation.weekOf(date))
        : null,
  });
}

/**
 * Every block lift's stall and fatigue signal and the lifter-level flag
 * (issue #913), as the app and `dpr_status` both read them: weeks the
 * rotation held a lift don't count toward its expected gain.
 */
export function blockStallSignals(input: {
  block: { startedAt: Date } | null;
  liftIds: readonly string[];
  snapshot: DprSnapshot;
  settings: Pick<DprUserSettings, "experience">;
  rotation: DprRotation | null;
  weekStart: number | null | undefined;
  dayKeyOf: (date: Date) => string;
  now: Date;
}): { fatigue: DprFatigue; lifts: Map<string, LiftStallSignal> } {
  const { block, rotation, dayKeyOf } = input;
  const weekStart = input.weekStart ?? 0;
  const rotationOf = new Map(rotation?.lifts.map((lift) => [lift.exerciseId, lift]));
  return detectFatigue(
    new Map(
      input.liftIds.map((id) => {
        const entry = rotationOf.get(id);
        return [
          id,
          liftStallSignal({
            snapshot: input.snapshot,
            exerciseId: id,
            settings: input.settings,
            rotation:
              block && rotation?.rotating && entry
                ? {
                    pushedWeeks: entry.pushedWeeks,
                    since: block.startedAt,
                    weekOf: (date) => rotationWeekOf(dayKeyOf(date), weekStart),
                  }
                : null,
            now: input.now,
          }),
        ];
      }),
    ),
  );
}
