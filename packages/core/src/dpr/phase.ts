import type { DprDeloadPlan } from "./deload";
import { DELOAD_TUNING } from "./deload";
import { E1RM_FILTER_TUNING, type E1rmBand, runE1rmFilter } from "./estimate";
import type { ExperienceLevel } from "./goal";
import { type DprLiftGoal, liftEstimateSessions, snapshotRpeBias } from "./lift-status";
import { type PhaseBlockInfo, isRollingPhase } from "./phase-block";
import type { DprSnapshot } from "./snapshot";

/**
 * A rolling phase's goal (PRP v2, issue #917) is a forecast, not a promise:
 * the lift's e1RM estimate (issue #909) carried forward at the filter's own
 * expected weekly rate for the phase's level, to the next deload week (issue
 * #915). It moves with every session, like the estimate it comes from.
 * Nothing here is stored (ADR-016).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** The expected e1RM gain over `weeks`, as a fraction, at the estimate's own rate. */
export function forecastGain(level: ExperienceLevel, weeks: number): number {
  const rate = E1RM_FILTER_TUNING.weeklyRate[level] ?? E1RM_FILTER_TUNING.weeklyRate.intermediate;
  return rate * Math.max(0, weeks);
}

/** An e1RM `weeks` from now at the expected rate for `level`. */
export function forecastE1rm(e1rm: number, level: ExperienceLevel, weeks: number): number {
  return round2(e1rm * (1 + forecastGain(level, weeks)));
}

/**
 * Where a phase's forecast points: the first day of its next deload week, or
 * a full deload rhythm from now when none is scheduled (a deload week now).
 */
export function phaseForecastDate(
  deload: Pick<DprDeloadPlan, "next" | "everyWeeks"> | null,
  now: Date,
): Date {
  if (deload?.next) return new Date(`${deload.next}T12:00:00Z`);
  const every = deload?.everyWeeks ?? DELOAD_TUNING.everyWeeks.intermediate;
  return new Date(now.getTime() + every * WEEK_MS);
}

/** A new phase's first forecast date: its first scheduled deload week. */
export function firstForecastDate(level: ExperienceLevel, start: Date): Date {
  const every = DELOAD_TUNING.everyWeeks[level] ?? DELOAD_TUNING.everyWeeks.intermediate;
  return new Date(start.getTime() + every * WEEK_MS);
}

export interface DprLiftForecast {
  /** The forecast e1RM at `at`. */
  e1rm: number;
  /** The estimate's 80% band, carried forward and widened for the weeks ahead. */
  band: E1rmBand;
  at: Date;
}

/** A lift's forecast e1RM at `at`, from its estimate as of `now`; null with no history to estimate from. */
export function liftForecast(input: {
  snapshot: DprSnapshot;
  exerciseId: string;
  level: ExperienceLevel;
  at: Date;
  now: Date;
}): DprLiftForecast | null {
  const { estimate } = runE1rmFilter(liftEstimateSessions(input.snapshot, input.exerciseId), {
    now: input.now,
    experience: input.level,
    rpeBias: snapshotRpeBias(input.snapshot),
  });
  if (!estimate) return null;
  const weeks = Math.max(0, (input.at.getTime() - input.now.getTime()) / WEEK_MS);
  const growth = 1 + forecastGain(input.level, weeks);
  const tune = E1RM_FILTER_TUNING;
  const sd = Math.sqrt(estimate.sd ** 2 + tune.weeklySd ** 2 * weeks);
  const e1rm = estimate.e1rm * growth;
  return {
    e1rm: round2(e1rm),
    band: {
      low: round2(Math.max(0, e1rm * (1 - tune.bandZ * sd))),
      high: round2(e1rm * (1 + tune.bandZ * sd)),
    },
    at: input.at,
  };
}

export interface DprPhaseLiftGoal extends DprLiftGoal {
  /** When the goal is for: a fixed block's end, a phase's forecast date. */
  goalDate: Date | null;
  /** A phase's goal is a forecast from the estimate, a fixed block's a stored target. */
  forecast: boolean;
}

/**
 * The goal a lift is shown against. A fixed block keeps its stored goal; a
 * rolling phase forecasts one to `forecastAt`, from the estimate, else from
 * the stored baseline.
 */
export function blockLiftGoal(input: {
  block: PhaseBlockInfo & { experience: ExperienceLevel };
  stored: DprLiftGoal;
  snapshot: DprSnapshot;
  exerciseId: string;
  /** The phase's forecast date (`phaseForecastDate`). */
  forecastAt: Date;
  now: Date;
}): DprPhaseLiftGoal {
  const { block, stored } = input;
  if (!isRollingPhase(block)) {
    return { ...stored, goalDate: block.endsAt, forecast: false };
  }
  const forecast = liftForecast({
    snapshot: input.snapshot,
    exerciseId: input.exerciseId,
    level: block.experience,
    at: input.forecastAt,
    now: input.now,
  });
  const weeks = Math.max(0, (input.forecastAt.getTime() - input.now.getTime()) / WEEK_MS);
  const goalE1rm =
    forecast?.e1rm ??
    (stored.baselineE1rm === null
      ? null
      : forecastE1rm(stored.baselineE1rm, block.experience, weeks));
  return {
    baselineE1rm: stored.baselineE1rm,
    goalE1rm,
    goalDate: input.forecastAt,
    forecast: true,
  };
}
