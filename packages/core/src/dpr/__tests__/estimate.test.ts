import { describe, expect, it } from "vitest";
import { backtestHistory, summarizeBacktest } from "../backtest";
import type { DprSet } from "../decide";
import { sessionE1rm } from "../e1rm";
import {
  E1RM_FILTER_TUNING,
  type EstimateSession,
  e1rmTargetWeight,
  estimateE1rm,
  learnRpeBias,
  runE1rmFilter,
} from "../estimate";
import { DPR_PRESETS } from "../presets";
import { syntheticLifter, syntheticProfileFor } from "./fixtures/synthetic-lifter";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const working = (weight: number, reps: number, rpe: number | null): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});
const s3 = (n: number, weight: number, reps: number, rpe: number | null): EstimateSession => ({
  date: day(n),
  sets: [working(weight, reps, rpe), working(weight, reps, rpe), working(weight, reps, rpe)],
});
const range = { low: 3, high: 6 };
/** Twice a week at 225 × 5 @ RPE 8 (e1RM 277.5). */
const steady = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => s3(from + i * 3.5, 225, 5, 8));

describe("estimateE1rm", () => {
  it("has nothing to say with no measurable set", () => {
    expect(estimateE1rm([], { now: day(1) })).toBeNull();
    expect(estimateE1rm([s3(0, 0, 5, 8)], { now: day(1) })).toBeNull();
  });

  it("is unsure of a new lift and sure after a few sessions", () => {
    const one = estimateE1rm(steady(0, 1), { now: day(1), repRange: range });
    expect(one?.uncertain).toBe(true);
    const many = estimateE1rm(steady(0, 6), { now: day(19), repRange: range });
    expect(many?.uncertain).toBe(false);
    expect(many?.e1rm).toBeGreaterThan(275);
    expect(many?.e1rm).toBeLessThan(290);
    expect(many?.band.low).toBeLessThan(many?.e1rm ?? 0);
    expect(many?.band.high).toBeGreaterThan(many?.e1rm ?? 0);
    expect(many?.measurements).toBe(6);
  });

  it("drifts up at the lifter's level's rate", () => {
    const at = (experience: "novice" | "advanced") =>
      estimateE1rm(steady(0, 6), { now: day(25), experience })?.e1rm ?? 0;
    expect(at("novice")).toBeGreaterThan(at("advanced"));
  });

  it("widens and fades after a layoff", () => {
    const fresh = estimateE1rm(steady(0, 6), { now: day(19) });
    const back = estimateE1rm(steady(0, 6), { now: day(19 + 56) });
    expect(back?.uncertain).toBe(true);
    expect(back?.e1rm).toBeLessThan(fresh?.e1rm ?? 0);
  });

  it("widens on a change of rep range or tempo, and with an open injury", () => {
    const keyed = steady(0, 6).map((s) => ({ ...s, repRange: range }));
    const base = estimateE1rm(keyed, { now: day(19), repRange: range });
    const otherRange = estimateE1rm(keyed, {
      now: day(19),
      repRange: { low: 8, high: 12 },
    });
    expect(otherRange?.sd).toBeGreaterThan(base?.sd ?? 1);
    const tempoed = steady(0, 6).map((s) => ({ ...s, repRange: range, tempo: null }));
    const slow = estimateE1rm(tempoed, { now: day(19), repRange: range, tempo: "4-1-1" });
    expect(slow?.sd).toBeGreaterThan(base?.sd ?? 1);
    // A slower tempo moves less load.
    expect(slow?.e1rm).toBeLessThan(base?.e1rm ?? 0);
    const injured = estimateE1rm(steady(0, 6), { now: day(19), repRange: range, injured: true });
    expect(injured?.uncertain).toBe(true);
  });

  it("trusts low reps near failure over high reps, and RPE over none", () => {
    const sd = (session: EstimateSession) => estimateE1rm([session], { now: day(1) })?.sd ?? 0;
    expect(sd(s3(0, 225, 3, 9))).toBeLessThan(sd(s3(0, 135, 15, 9)));
    expect(sd(s3(0, 225, 5, 9))).toBeLessThan(sd(s3(0, 225, 5, 7)));
    expect(sd(s3(0, 225, 5, 8))).toBeLessThan(sd(s3(0, 225, 5, null)));
  });

  it("reads RPE through the lifter's bias", () => {
    const plain = estimateE1rm(steady(0, 4), { now: day(12) })?.e1rm ?? 0;
    const biased = estimateE1rm(steady(0, 4), { now: day(12), rpeBias: 1 })?.e1rm ?? 0;
    // One more rep in reserve than logged: a higher e1RM.
    expect(biased).toBeGreaterThan(plain);
  });
});

describe("the RPE sanity check (was median-of-3, issue #385)", () => {
  const history = steady(0, 4);

  it("flags an RPE far under the prediction and judges it at the prediction", () => {
    const { steps } = runE1rmFilter([...history, s3(14, 225, 5, 4)], { now: day(15) });
    const last = steps[steps.length - 1];
    expect(last).toMatchObject({ rpeCheck: "low", loggedRpe: 4 });
    expect(last?.judgedRpe).toBeGreaterThanOrEqual(7.5);
  });

  it("flags an RPE far over the prediction, and accepts it once it repeats", () => {
    const bad = [s3(14, 225, 3, 10), s3(17, 225, 3, 10), s3(20, 225, 3, 10)].map((s) => ({
      ...s,
      sets: s.sets.map((set) => ({ ...set, rpe: 9.5 })),
    }));
    const { steps } = runE1rmFilter([...history, ...bad], { now: day(21) });
    expect(steps.slice(-3).map((step) => step.rpeCheck)).toEqual(["high", "high", "normal"]);
  });

  it("needs two earlier sessions, and doesn't second-guess a light day", () => {
    expect(
      runE1rmFilter([s3(0, 225, 5, 8), s3(3, 225, 5, 4)], { now: day(4) }).steps[1],
    ).toMatchObject({ rpeCheck: "normal" });
    const light = { ...s3(14, 225, 5, 4), intensity: "light" as const };
    expect(runE1rmFilter([...history, light], { now: day(15) }).steps.at(-1)?.rpeCheck).toBe(
      "normal",
    );
  });

  it("allows more RPE slack on high-rep sets, where Epley is loose", () => {
    const raises = Array.from({ length: 4 }, (_, i) => s3(i * 3.5, 25, 15, 8));
    // 25 × 15 @ 8 is ~18 to failure; at 30 × 15 the prediction is near failure.
    const { steps } = runE1rmFilter([...raises, s3(14, 25, 15, 5)], { now: day(15) });
    expect(steps.at(-1)?.rpeCheck).toBe("normal");
  });
});

describe("e1rmTargetWeight", () => {
  it("is the weight for the reps at the RPE, in the lifter's scale", () => {
    expect(e1rmTargetWeight(277.5, 5, 8)).toBeCloseTo(225, 5);
    // A lifter who under-calls reserve by a rep gets a lighter weight for "RPE 8".
    expect(e1rmTargetWeight(277.5, 5, 8, 1)).toBeLessThan(225);
  });
});

describe("learnRpeBias", () => {
  const session = (sets: DprSet[]) => ({ sets });

  it("is 0 without a set taken to failure", () => {
    expect(learnRpeBias([session([working(225, 5, 8), working(225, 5, 9)])])).toBe(0);
  });

  it("learns that RPE 9 with three reps left under-calls reserve", () => {
    // Failure at 225 × 8 after two sets: the first two had 8 + fatigue to go.
    const sets = [
      working(225, 5, 9),
      working(225, 5, 9),
      { ...working(225, 8, 10), kind: "failure" as const },
    ];
    const bias = learnRpeBias(Array.from({ length: 10 }, () => session(sets)));
    expect(bias).toBeGreaterThan(1);
    expect(bias).toBeLessThanOrEqual(1.5);
  });

  it("shrinks toward 0 on little evidence", () => {
    const sets = [working(225, 5, 9), { ...working(225, 8, 10), kind: "failure" as const }];
    const one = learnRpeBias([session(sets)]);
    const many = learnRpeBias(Array.from({ length: 20 }, () => session(sets)));
    expect(one).toBeGreaterThan(0);
    expect(one).toBeLessThan(many);
  });
});

describe("the synthetic lifter (backtest, issue #906)", () => {
  const seeds = [909, 1, 2, 3, 4, 5, 6, 7];

  it("learns the lifter's RPE bias in the right direction", () => {
    for (const seed of seeds.slice(0, 3)) {
      expect(learnRpeBias(syntheticLifter(seed).history)).toBeGreaterThan(0);
    }
  });

  it("predicts each session's true e1RM better than the median of the last three", () => {
    let filter = 0;
    let median = 0;
    let covered = 0;
    let count = 0;
    for (const seed of seeds) {
      const { history, truth } = syntheticLifter(seed);
      const rpeBias = learnRpeBias(history);
      for (const id of ["squat", "bench", "row", "lateral", "press"]) {
        const entries = history.filter((entry) => entry.exerciseId === id);
        const topSetOnly = syntheticProfileFor(id)?.backoffPct != null;
        const { steps } = runE1rmFilter(entries, { now: day(400), rpeBias, topSetOnly });
        steps.forEach((step, i) => {
          if (i < 3 || !step.prior) return;
          const entry = entries[i];
          const actual = entry && truth.get(entry)?.e1rm;
          if (!actual) return;
          const last3 = entries
            .slice(i - 3, i)
            .map((e) => sessionE1rm(e.sets))
            .sort((a, b) => a - b);
          filter += Math.abs(step.prior.e1rm / actual - 1);
          median += Math.abs((last3[1] as number) / actual - 1);
          const half = E1RM_FILTER_TUNING.bandZ * step.prior.sd;
          if (Math.abs(actual / step.prior.e1rm - 1) <= half) covered++;
          count++;
        });
      }
    }
    expect(filter / count).toBeLessThan(0.027);
    expect(filter / count).toBeLessThan((median / count) * 0.85);
    // The 80% band holds the truth about 80% of the time.
    expect(covered / count).toBeGreaterThan(0.7);
    expect(covered / count).toBeLessThan(0.9);
  });

  it("doesn't score worse than the median-of-3 engine did", () => {
    // Before issue #909, over these seeds and the three presets: mean |RPE
    // error| 2.0524, 59 of 559 followed UP calls missed.
    let rpe = 0;
    let count = 0;
    let missed = 0;
    let followed = 0;
    for (const seed of seeds) {
      const history = syntheticLifter(seed).history;
      for (const preset of ["moderate", "conservative", "aggressive"] as const) {
        const summary = summarizeBacktest(
          backtestHistory(history, {
            preset: DPR_PRESETS[preset],
            incrementFor: () => 5,
            profileFor: syntheticProfileFor,
          }),
        );
        rpe += (summary.meanAbsRpeError ?? 0) * summary.count;
        count += summary.count;
        missed += summary.upMissed;
        followed += summary.upFollowed;
      }
    }
    expect(rpe / count).toBeLessThanOrEqual(2.0524);
    expect(missed / followed).toBeLessThanOrEqual(59 / 559);
  });
});
