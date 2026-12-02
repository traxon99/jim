import { epleyRepsToFailure, epleyWeightForReps } from "../epley";
import type { DprSession, DprSet, RepRange } from "./decide";
import { rpeAdjustedE1rm } from "./e1rm";
import type { ExperienceLevel } from "./goal";
import { countsForDpr, dprSetRpe, isCalibrationSet, isFailureSet } from "./set-kinds";
import { tempoKey, tempoPenalty } from "./tempo";

/**
 * A personal e1RM estimate with an uncertainty band (PRP v2, issue #909).
 *
 * A one-dimensional Kalman filter runs over a lift's sessions, oldest first:
 *
 * - **Predict.** Between sessions the e1RM drifts up by the expected weekly
 *   rate for the lifter's level (for at most two weeks of a gap: no one gets
 *   stronger off the gym), and fades after three weeks off. Its variance
 *   grows with time, more after two weeks off, and on a change of rep range
 *   or tempo. An open injury on the lift widens it once more at the end.
 * - **Update.** Each session's top set is a measurement. Its noise is low for
 *   few reps near failure and grows with reps to failure, with reps in
 *   reserve, without an RPE, on a light day, and when the RPE looks off for
 *   the load (the old median-of-3 sanity check, now judged against the
 *   filter's own prediction).
 *
 * RPE is read through the lifter's RPE bias (`learnRpeBias`), so the
 * estimate is in "true" reps in reserve; `e1rmTargetWeight` converts a target
 * RPE back into the lifter's own scale. A pure function of the history it is
 * given (ADR-016): nothing here is stored.
 */

/** Every tunable number of the filter, tuned with the backtest (issue #906). */
export const E1RM_FILTER_TUNING = {
  /** Expected e1RM gain per training week, by level (report §2.2, mid-points). */
  weeklyRate: { novice: 0.02, intermediate: 0.0075, advanced: 0.002 } as Record<
    ExperienceLevel,
    number
  >,
  /** Drift is credited for at most this many weeks of a gap. */
  maxDriftWeeks: 2,
  /** A gap this long costs no strength yet; after it, `detrainingPerWeek` a week. */
  detrainingGraceDays: 21,
  detrainingPerWeek: 0.01,
  maxDetraining: 0.15,
  /** Process noise: relative SD the e1RM wanders per √week. */
  weeklySd: 0.015,
  /** After this many days off, the SD grows `layoffSdPerWeek` per extra week. */
  layoffGraceDays: 14,
  layoffSdPerWeek: 0.0125,
  /** A change of rep range or tempo between sessions. */
  keyChangeSd: 0.04,
  /** An open injury on the lift, at the end. */
  injurySd: 0.05,
  /**
   * A set taken to failure at n reps had between n and n + 1 in it; it is
   * read as this much past n.
   */
  failureReserve: 0.5,
  /** Measurement noise: relative SD for a set of ≤5 reps to failure… */
  baseSd: 0.025,
  /** …plus this per rep to failure past 5… */
  perRepSd: 0.006,
  /** …plus this per rep in reserve… */
  perReserveSd: 0.01,
  /** …and this (in quadrature) with no RPE logged. */
  noRpeSd: 0.06,
  /** Light days and RPEs that look off are measured this much less sharply. */
  lightMultiplier: 1.5,
  offMultiplier: 3,
  /**
   * An RPE this many points off the prediction looks off (was
   * RPE_ABNORMAL_POINTS), or more where the prediction is loose in reps:
   * `rpeOffSds` SDs of the predicted reps to failure (high-rep sets).
   */
  rpeOffPoints: 3,
  rpeOffSds: 2,
  /** RPEs are only second-guessed with this many earlier measurements… */
  checkMinMeasurements: 2,
  /** …and a prediction at least this sure (relative SD). */
  checkMaxSd: 0.08,
  /** Two looks-off sessions in a row the same way, and the third is a new normal. */
  newNormalAfter: 2,
  newNormalSd: 0.05,
  /**
   * A calibration set (issue #912): a low-rep set PRP asked for, taken near
   * failure. It is the best evidence there is, so its noise is cut to this
   * share and its RPE is never second-guessed.
   */
  calibrationMultiplier: 0.6,
  /** Above this relative SD the estimate is "uncertain". */
  uncertainSd: 0.05,
  /** The band is the 80% interval: ± this many SDs. */
  bandZ: 1.2816,
} as const;

/** The lifter's level when nothing says otherwise. */
const DEFAULT_LEVEL: ExperienceLevel = "intermediate";

export interface E1rmBand {
  low: number;
  high: number;
}

export interface E1rmEstimate {
  /** The estimated 1RM at the target tempo, in the user's units. */
  e1rm: number;
  /** The 80% band around it. */
  band: E1rmBand;
  /** Relative SD (0.04 = ±4%). */
  sd: number;
  /** The band is too wide to trust: a new lift, a layoff, a range or tempo change, an injury. */
  uncertain: boolean;
  /** Sessions measured. */
  measurements: number;
  /** The first session measured. */
  firstAt: Date;
  /** How the newest session's RPE compared with the prediction before it. */
  lastRpeCheck: RpeCheck;
  /** The newest session with a calibration set (issue #912), or null with none. */
  calibratedAt: Date | null;
}

/** How a session's RPE compares with what the estimate before it predicts. */
export type RpeCheck = "normal" | "low" | "high";

/** A session as the filter reads it; without a key it is taken to be the call's own. */
export interface EstimateSession extends DprSession {
  repRange?: RepRange;
  tempo?: string | null;
}

export interface EstimateOptions {
  now: Date;
  experience?: ExperienceLevel | null;
  /** Reps the lifter's logged reserve is off by (`learnRpeBias`); 0 takes RPE at its word. */
  rpeBias?: number;
  /** An open injury on the lift widens the band. */
  injured?: boolean;
  /** The key the estimate is for; sessions without one are taken to be at it. */
  repRange?: RepRange | null;
  tempo?: string | null;
  /** Judge only the first set at the top weight (a strength profile's back-offs, issue #908). */
  topSetOnly?: boolean;
}

/** What the filter made of one session. */
export interface EstimateStep {
  date: Date;
  /** The prediction before the session, or null for the first. */
  prior: { e1rm: number; sd: number; measurements: number } | null;
  rpeCheck: RpeCheck;
  /** The top sets' average RPE as logged and as judged (the prediction's, when it looked low). */
  loggedRpe: number | null;
  judgedRpe: number | null;
  /**
   * The set measured: its weight and reps, and its rep range and tempo key
   * (`range@tempo`), for comparisons at a fixed load (issue #913).
   */
  weight: number;
  reps: number;
  key: string;
  light: boolean;
  calibrated: boolean;
  /** The session's e1RM as measured, at no tempo. */
  measured: number;
}

export interface E1rmFilterResult {
  estimate: E1rmEstimate | null;
  /** One per session with a measurable set, oldest first. */
  steps: EstimateStep[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_DAYS = 7;

interface TopSet {
  weight: number;
  reps: number;
  rpe: number | null;
  failure: boolean;
  calibration: boolean;
}

/**
 * The working sets at the session's top weight (the first alone with
 * `topSetOnly`). A calibration set with an RPE (issue #912) is the session's
 * measurement whatever else was lifted, so it alone is returned.
 */
function topSetsOf(sets: readonly DprSet[], topSetOnly: boolean): TopSet[] {
  const working: TopSet[] = [];
  for (const set of sets) {
    if (!countsForDpr(set.kind) || set.weight === null || set.reps === null) continue;
    if (set.weight <= 0 || set.reps <= 0) continue;
    const rpe = dprSetRpe(set);
    working.push({
      weight: set.weight,
      reps: set.reps,
      rpe,
      failure: isFailureSet(set),
      calibration: isCalibrationSet(set),
    });
  }
  if (working.length === 0) return [];
  const calibration = working.filter((set) => set.calibration);
  if (calibration.length > 0) {
    const heaviest = Math.max(...calibration.map((set) => set.weight));
    return calibration.filter((set) => set.weight === heaviest).slice(0, 1);
  }
  const top = Math.max(...working.map((set) => set.weight));
  const atTop = working.filter((set) => set.weight === top);
  return topSetOnly ? atTop.slice(0, 1) : atTop;
}

/** Reps in reserve a set really had, from its RPE and the lifter's bias. */
function reserveOf(set: TopSet, rpe: number | null, bias: number): number {
  if (set.failure) return E1RM_FILTER_TUNING.failureReserve;
  if (rpe === null) return 0;
  return Math.max(0, 10 - rpe + bias);
}

function keyOf(session: EstimateSession, options: EstimateOptions): string {
  const range = session.repRange ?? options.repRange;
  const tempo = session.tempo !== undefined ? session.tempo : (options.tempo ?? null);
  return `${range ? `${range.low}-${range.high}` : ""}@${tempoKey(tempo) ?? ""}`;
}

/** The share of e1RM a tempo costs against no tempo, to measure every tempo on one scale. */
function tempoFactor(tempo: string | null | undefined): number {
  return 1 - tempoPenalty(null, tempo ?? null);
}

function sessionTempo(session: EstimateSession, options: EstimateOptions): string | null {
  return session.tempo !== undefined ? (session.tempo ?? null) : (options.tempo ?? null);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** The expected average RPE (in the lifter's scale) of top sets at an e1RM. */
function expectedRpe(top: readonly TopSet[], e1rm: number, bias: number): number {
  const total = top.reduce((sum, set) => {
    const reserve = epleyRepsToFailure(e1rm, set.weight) - set.reps;
    return sum + 10 - (reserve - bias);
  }, 0);
  return total / top.length;
}

/**
 * Runs the filter over a lift's sessions and returns the estimate as of
 * `options.now` with each session's step (its prediction and RPE check).
 */
export function runE1rmFilter(
  sessions: readonly EstimateSession[],
  options: EstimateOptions,
): E1rmFilterResult {
  const tune = E1RM_FILTER_TUNING;
  const bias = options.rpeBias ?? 0;
  const rate = tune.weeklyRate[options.experience ?? DEFAULT_LEVEL] ?? 0;
  const oldestFirst = [...sessions]
    .filter((session) => session.date <= options.now)
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  // State: e1RM on the no-tempo scale, and its relative variance.
  let x = 0;
  let p = 0;
  let measurements = 0;
  let lastDate: Date | null = null;
  let lastKey: string | null = null;
  let firstAt: Date | null = null;
  let calibratedAt: Date | null = null;
  let lastRpeCheck: RpeCheck = "normal";
  const recentChecks: RpeCheck[] = [];
  const steps: EstimateStep[] = [];

  const predict = (to: Date, key: string | null) => {
    if (lastDate === null) return;
    const days = Math.max(0, (to.getTime() - lastDate.getTime()) / DAY_MS);
    const weeks = days / WEEK_DAYS;
    x *= 1 + rate * Math.min(weeks, tune.maxDriftWeeks);
    if (days > tune.detrainingGraceDays) {
      const lost = ((days - tune.detrainingGraceDays) / WEEK_DAYS) * tune.detrainingPerWeek;
      x *= 1 - Math.min(tune.maxDetraining, lost);
    }
    p += tune.weeklySd ** 2 * weeks;
    if (days > tune.layoffGraceDays) {
      p += (((days - tune.layoffGraceDays) / WEEK_DAYS) * tune.layoffSdPerWeek) ** 2;
    }
    if (key !== null && lastKey !== null && key !== lastKey) p += tune.keyChangeSd ** 2;
  };

  for (const session of oldestFirst) {
    const top = topSetsOf(session.sets, options.topSetOnly ?? false);
    if (top.length === 0) continue;
    const key = keyOf(session, options);
    predict(session.date, key);
    const factor = tempoFactor(sessionTempo(session, options));
    const prior = measurements > 0 ? { e1rm: x * factor, sd: Math.sqrt(p), measurements } : null;

    const light = session.intensity === "light";
    const calibrated = top.some((set) => set.calibration);
    const rpes = top.map((set) => set.rpe);
    const loggedRpe = rpes.every((rpe): rpe is number => rpe !== null)
      ? rpes.reduce((sum, rpe) => sum + rpe, 0) / rpes.length
      : null;

    // Does the RPE look off for the load, against the prediction?
    let rpeCheck: RpeCheck = "normal";
    let judgedRpe = loggedRpe;
    if (
      prior &&
      !light &&
      !calibrated &&
      loggedRpe !== null &&
      prior.measurements >= tune.checkMinMeasurements &&
      prior.sd <= tune.checkMaxSd
    ) {
      const expected = expectedRpe(top, prior.e1rm, bias);
      // Reps to failure move 30 × e1RM / weight per unit of relative e1RM error.
      const lightest = Math.min(...top.map((set) => set.weight));
      const repsSd = 30 * (prior.e1rm / lightest) * Math.sqrt(p + tune.baseSd ** 2);
      const off = Math.max(tune.rpeOffPoints, tune.rpeOffSds * repsSd);
      if (expected <= 10 && expected - loggedRpe >= off) rpeCheck = "low";
      else if (loggedRpe - expected >= off) rpeCheck = "high";
      if (rpeCheck !== "normal") {
        const repeats = recentChecks.slice(-tune.newNormalAfter);
        if (repeats.length === tune.newNormalAfter && repeats.every((c) => c === rpeCheck)) {
          // A third session the same way is a new normal, not a one-off.
          rpeCheck = "normal";
          p += tune.newNormalSd ** 2;
        } else if (rpeCheck === "low") {
          judgedRpe = Math.round(expected * 2) / 2;
        }
      }
    }
    if (!light) recentChecks.push(rpeCheck);

    // The measurement: the top set with the most reps, at its judged RPE.
    const best = top.reduce((a, b) => (b.reps > a.reps ? b : a));
    const rpe = best.failure ? 10 : rpeCheck === "low" ? judgedRpe : best.rpe;
    const reserve = reserveOf(best, rpe, bias);
    const toFailure = best.reps + reserve;
    const z = rpeAdjustedE1rm(best.weight, toFailure, null) / factor;
    let r = tune.baseSd + tune.perRepSd * Math.max(0, toFailure - 5) + tune.perReserveSd * reserve;
    if (rpe === null) r = Math.sqrt(r ** 2 + tune.noRpeSd ** 2);
    if (light) r *= tune.lightMultiplier;
    if (rpeCheck !== "normal") r *= tune.offMultiplier;
    if (calibrated) {
      r *= tune.calibrationMultiplier;
      calibratedAt = session.date;
    }

    if (measurements === 0) {
      x = z;
      p = r ** 2;
    } else {
      const gain = p / (p + r ** 2);
      x *= 1 + gain * (z / x - 1);
      p *= 1 - gain;
    }
    measurements++;
    firstAt ??= session.date;
    if (!light) lastRpeCheck = rpeCheck;
    lastDate = session.date;
    lastKey = key;
    steps.push({
      date: session.date,
      prior,
      rpeCheck,
      loggedRpe,
      judgedRpe,
      weight: best.weight,
      reps: best.reps,
      key,
      light,
      calibrated,
      measured: z,
    });
  }

  if (measurements === 0 || firstAt === null) return { estimate: null, steps };
  // A call at a rep range or tempo the lift wasn't last done at is less sure.
  const targetKey = options.repRange ? keyOf({ date: options.now, sets: [] }, options) : null;
  predict(options.now, targetKey);
  if (options.injured) p += tune.injurySd ** 2;
  const sd = Math.sqrt(p);
  const e1rm = x * tempoFactor(options.tempo);
  return {
    estimate: {
      e1rm: round2(e1rm),
      band: {
        low: round2(e1rm * Math.max(0, 1 - tune.bandZ * sd)),
        high: round2(e1rm * (1 + tune.bandZ * sd)),
      },
      sd: Math.round(sd * 10000) / 10000,
      uncertain: sd > tune.uncertainSd,
      measurements,
      firstAt,
      lastRpeCheck,
      calibratedAt,
    },
    steps,
  };
}

/** The estimate alone (`runE1rmFilter`). */
export function estimateE1rm(
  sessions: readonly EstimateSession[],
  options: EstimateOptions,
): E1rmEstimate | null {
  return runE1rmFilter(sessions, options).estimate;
}

/**
 * The weight for `reps` reps at `rpe` in the lifter's own scale, from an
 * e1RM: the bias turns the logged reserve into the true one. Unrounded.
 */
export function e1rmTargetWeight(e1rm: number, reps: number, rpe: number, rpeBias = 0): number {
  return epleyWeightForReps(e1rm, reps + Math.max(0, 10 - rpe + rpeBias));
}

export const RPE_BIAS_TUNING = {
  /** Only sets logged at or above this RPE count as near failure. */
  minRpe: 7,
  /** Only sets within this fraction of the failure set's weight. */
  maxLoadGap: 0.15,
  /**
   * Reps a set near failure costs the sets after it at the same load: the
   * failure set came later and more tired, so each set between adds this to
   * the reserve the earlier set really had.
   */
  fatigueRepsPerSet: 1,
  /** Each pair's difference is clamped to ± this. */
  maxPairDiff: 3,
  /** Shrinks the mean toward 0 as if this many pairs said 0. */
  priorPairs: 5,
  /** The bias stays within ± this many reps. */
  maxBias: 1.5,
  /** A pair read against a calibration set counts as this many (issue #912). */
  calibrationPairWeight: 2,
} as const;

/**
 * The lifter's RPE bias in reps (issue #909): how many more reps in reserve
 * they really had than their RPE said. Learned from sessions with an anchor,
 * a set taken to failure or a calibration set (issue #912), and RPE-logged
 * sets near failure at a similar load: the anchor says what the e1RM was
 * (less the fatigue of the sets in between), so it says what the other sets'
 * RPE should have been. A failure anchor is read against the sets before it;
 * a calibration set, usually the first at the top weight, against the sets on
 * both sides, and its pairs weigh `calibrationPairWeight`. Positive means
 * they under-call reserve (RPE 8 with 3 left), the common direction. Shrunk
 * toward 0 with little evidence.
 */
export function learnRpeBias(sessions: readonly Pick<DprSession, "sets">[]): number {
  const tune = RPE_BIAS_TUNING;
  let sum = 0;
  let pairs = 0;
  for (const session of sessions) {
    const working = session.sets.filter(
      (set) =>
        countsForDpr(set.kind) &&
        set.weight !== null &&
        set.reps !== null &&
        set.weight > 0 &&
        set.reps > 0,
    );
    working.forEach((anchor, at) => {
      const failure = isFailureSet(anchor);
      const calibration = isCalibrationSet(anchor);
      if (!failure && !calibration) return;
      const anchorWeight = anchor.weight as number;
      // A calibration set short of failure is read at its RPE: near failure is where RPE is sharpest.
      const reserve = failure
        ? E1RM_FILTER_TUNING.failureReserve
        : 10 - (dprSetRpe(anchor) as number);
      const e1rm = rpeAdjustedE1rm(anchorWeight, (anchor.reps as number) + reserve, 10);
      const weight = calibration ? tune.calibrationPairWeight : 1;
      working.forEach((set, index) => {
        if (index === at || (index > at && !calibration)) return;
        if (isFailureSet(set) || isCalibrationSet(set)) return;
        if (set.rpe === null || set.rpe < tune.minRpe) return;
        const setWeight = set.weight as number;
        if (Math.abs(setWeight - anchorWeight) > anchorWeight * tune.maxLoadGap) return;
        // Sets before the anchor were fresher than it, sets after it more tired.
        const fatigue = (at - index) * tune.fatigueRepsPerSet;
        const trueReserve = epleyRepsToFailure(e1rm, setWeight) + fatigue - (set.reps as number);
        const diff = trueReserve - (10 - set.rpe);
        sum += weight * Math.max(-tune.maxPairDiff, Math.min(tune.maxPairDiff, diff));
        pairs += weight;
      });
    });
  }
  if (pairs === 0) return 0;
  const bias = sum / (pairs + tune.priorPairs);
  return Math.round(Math.max(-tune.maxBias, Math.min(tune.maxBias, bias)) * 10) / 10;
}
