import { epleyRepsToFailure } from "../../../epley";
import type { DprHistoryEntry, DprSet, RepRange } from "../../decide";
import { DPR_PROFILES, type DprProfile } from "../../profile";

/**
 * A synthetic lifter for the backtest (issue #909): 36 weeks of five lifts,
 * one per profile and one on the v1 rules, with a known true e1RM that grows
 * at an intermediate rate, day-to-day readiness, a four-week layoff, and RPE
 * logged the way people log it: about 0.75 high (under-calling reps left),
 * noisy, sometimes missing, now and then mislogged. Every few sessions the
 * last set is taken to failure. Seeded, so every run is the same history.
 */

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number): number {
  const u = Math.max(1e-9, random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

interface LiftSpec {
  id: string;
  profile: DprProfile | null;
  range: RepRange;
  e1rm: number;
  increment: number;
  /** Days of the week it's trained (0 = Monday). */
  days: readonly number[];
}

export const SYNTHETIC_LIFTS: readonly LiftSpec[] = [
  {
    id: "squat",
    profile: DPR_PROFILES.strength,
    range: { low: 3, high: 6 },
    e1rm: 315,
    increment: 5,
    days: [0, 3],
  },
  {
    id: "bench",
    profile: DPR_PROFILES.size,
    range: { low: 6, high: 10 },
    e1rm: 225,
    increment: 5,
    days: [1, 4],
  },
  {
    id: "row",
    profile: DPR_PROFILES.secondary,
    range: { low: 8, high: 12 },
    e1rm: 200,
    increment: 5,
    days: [1, 4],
  },
  {
    id: "lateral",
    profile: DPR_PROFILES.accessory,
    range: { low: 10, high: 20 },
    e1rm: 42,
    increment: 5,
    days: [0, 3],
  },
  { id: "press", profile: null, range: { low: 6, high: 10 }, e1rm: 135, increment: 5, days: [2] },
];

const WEEKS = 36;
const LAYOFF_WEEKS = [18, 19, 20, 21];
const LAYOFF_START = 18;
const LAYOFF_END = 21;
const WEEKLY_GAIN = 0.0075;
const RPE_BIAS = 0.75;

const round = (weight: number, step: number) => Math.max(step, Math.round(weight / step) * step);

/** What really happened in a synthetic session, for scoring the e1RM estimate. */
export interface SyntheticTruth {
  e1rm: number;
  mislogged: boolean;
}

export function syntheticHistory(seed = 909): DprHistoryEntry[] {
  return syntheticLifter(seed).history;
}

export function syntheticLifter(seed = 909): {
  history: DprHistoryEntry[];
  truth: Map<DprHistoryEntry, SyntheticTruth>;
} {
  const random = rng(seed);
  const truths = new Map<DprHistoryEntry, SyntheticTruth>();
  const start = Date.UTC(2026, 0, 5);
  const history: DprHistoryEntry[] = [];
  for (const lift of SYNTHETIC_LIFTS) {
    const load = lift.profile?.mode === "load";
    const target = load ? Math.ceil((lift.range.low + lift.range.high) / 2) : lift.range.high;
    let weight = round(lift.e1rm / (1 + (target + 2) / 30), lift.increment);
    let misses = 0;
    let session = 0;
    let trained = 0;
    for (let week = 0; week < WEEKS; week++) {
      if (LAYOFF_WEEKS.includes(week)) continue;
      if (week === LAYOFF_END + 1) weight = round(weight * 0.9, lift.increment);
      trained++;
      for (const dow of lift.days) {
        session++;
        const detrain = week > LAYOFF_START ? 0.97 : 1;
        const truth =
          lift.e1rm * (1 + WEEKLY_GAIN) ** trained * detrain * (1 + 0.025 * gaussian(random));
        const rir = 1 + 1.5 * random();
        const sets: DprSet[] = [];
        const toFailureSet = session % 6 === 0 && !load;
        const missingRpe = random() < 0.04;
        const mislog = random() < 0.03;
        const setCount = load ? 4 : 3;
        for (let i = 0; i < setCount; i++) {
          const setWeight = load && i > 0 ? round(weight * 0.9, lift.increment) : weight;
          const rtf = Math.max(0, epleyRepsToFailure(truth, setWeight) - (load ? 0 : i));
          const last = i === setCount - 1;
          if (toFailureSet && last) {
            const reps = Math.max(1, Math.floor(rtf));
            sets.push({ kind: "failure", weight: setWeight, reps, rpe: 10 });
            continue;
          }
          const cap = load && i === 0 ? target + 1 : lift.range.high;
          const reps = Math.max(1, Math.min(cap, Math.floor(rtf - rir)));
          const trueRpe = 10 - (rtf - reps);
          let rpe = Math.round((trueRpe + RPE_BIAS + 0.5 * gaussian(random)) * 2) / 2;
          if (mislog) rpe -= 3;
          rpe = Math.min(10, Math.max(5, rpe));
          sets.push({ kind: "working", weight: setWeight, reps, rpe: missingRpe ? null : rpe });
        }
        const entry: DprHistoryEntry = {
          exerciseId: lift.id,
          repRange: lift.range,
          date: new Date(start + (week * 7 + dow) * 86_400_000),
          sets,
        };
        history.push(entry);
        truths.set(entry, { e1rm: truth, mislogged: mislog && !missingRpe });
        // The lifter's own progression: up after hitting the target, down after two misses.
        const judged = load ? sets.slice(0, 1) : sets.filter((s) => s.kind === "working");
        const reps = Math.min(...judged.map((s) => s.reps ?? 0));
        if (reps >= target) {
          weight +=
            lift.profile?.mode === "double"
              ? Math.max(lift.increment, round(weight * 0.025, lift.increment))
              : lift.increment;
          misses = 0;
        } else if (reps < lift.range.low) {
          misses++;
          if (misses >= 2) {
            weight = round(weight * 0.9, lift.increment);
            misses = 0;
          }
        }
      }
    }
  }
  return { history: history.sort((a, b) => a.date.getTime() - b.date.getTime()), truth: truths };
}

export function syntheticProfileFor(exerciseId: string): DprProfile | null {
  return SYNTHETIC_LIFTS.find((lift) => lift.id === exerciseId)?.profile ?? null;
}
