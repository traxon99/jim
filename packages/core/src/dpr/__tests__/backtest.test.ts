import { describe, expect, it } from "vitest";
import { backtestHistory, summarizeBacktest } from "../backtest";
import { backtestExport } from "../backtest-export";
import type { DprHistoryEntry, DprSet } from "../decide";
import { DPR_PRESETS } from "../presets";
import {
  DPR_ENGINE_VERSION,
  dprSuggestionFrom,
  loggedTopSets,
  parseDprSuggestion,
  scoreSuggestion,
} from "../suggestion";

const range = { low: 6, high: 8 };
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const working = (weight: number, reps: number, rpe: number | null): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});
function entry(n: number, weight: number, reps: number, rpe: number, exerciseId = "bench") {
  return {
    exerciseId,
    repRange: range,
    date: day(n),
    sets: [working(weight, reps, rpe), working(weight, reps, rpe), working(weight, reps, rpe)],
  } satisfies DprHistoryEntry;
}
const options = { preset: DPR_PRESETS.moderate, incrementFor: () => 5 };

describe("loggedTopSets", () => {
  it("reads the heaviest working sets, ignoring warm-ups", () => {
    const logged = loggedTopSets([
      { kind: "warmup", weight: 135, reps: 5, rpe: null },
      working(185, 8, 7),
      working(195, 6, 8),
      working(195, 5, 9),
    ]);
    expect(logged).toMatchObject({ weight: 195, reps: 5, rpe: 8.5 });
    expect(logged?.e1rm).toBeGreaterThan(195);
  });

  it("has no RPE or e1RM when a top set lacks one", () => {
    expect(loggedTopSets([working(100, 8, null)])).toMatchObject({ rpe: null, e1rm: null });
  });

  it("is null with nothing to score", () => {
    expect(loggedTopSets([{ kind: "warmup", weight: 45, reps: 10, rpe: null }])).toBeNull();
  });
});

describe("scoreSuggestion", () => {
  const suggestion = {
    call: "increase",
    weight: 105,
    targetReps: 6,
    rpeCap: 8,
    repRange: range,
  } as const;

  it("scores weight, reps and RPE against what was lifted", () => {
    const logged = loggedTopSets([working(100, 8, 7)]);
    if (!logged) throw new Error("no logged sets");
    const score = scoreSuggestion(suggestion, logged);
    expect(score).toMatchObject({
      suggestedWeight: 105,
      loggedWeight: 100,
      weightDelta: -5,
      repsDelta: 2,
      followed: false,
      missed: false,
    });
    // 100 × 8 @ 7 is an e1RM of about 140, so 105 × 6 would be well under the cap.
    expect(score?.rpeError).toBeLessThan(0);
  });

  it("has no RPE error when the session had no RPE", () => {
    const logged = loggedTopSets([working(105, 6, null)]);
    if (!logged) throw new Error("no logged sets");
    expect(scoreSuggestion(suggestion, logged)?.rpeError).toBeNull();
  });

  it("scores nothing when PRP suggested no weight", () => {
    const logged = loggedTopSets([working(105, 6, 8)]);
    if (!logged) throw new Error("no logged sets");
    expect(scoreSuggestion({ ...suggestion, weight: null }, logged)).toBeNull();
  });
});

describe("backtestHistory", () => {
  const history = [
    entry(0, 100, 8, 7),
    entry(3, 100, 8, 7),
    entry(6, 105, 8, 8),
    entry(9, 110, 5, 9.5),
  ];

  it("replays oldest-first and skips the first session, which had no history", () => {
    const rows = backtestHistory(history, options);
    expect(rows.map((row) => row.date)).toEqual([day(3), day(6), day(9)]);
    expect(rows.map((row) => row.score.suggestedWeight)).toEqual([105, 105, 110]);
  });

  it("is the same whatever order the history arrives in", () => {
    expect(backtestHistory([...history].reverse(), options)).toEqual(
      backtestHistory(history, options),
    );
  });

  it("only judges a lift from its own earlier sessions", () => {
    const rows = backtestHistory([...history, entry(4, 200, 8, 7, "squat")], options);
    expect(rows.filter((row) => row.exerciseId === "squat")).toEqual([]);
    expect(rows.filter((row) => row.exerciseId === "bench")).toHaveLength(3);
  });

  it("summarizes error, step accuracy and UP calls followed by a miss", () => {
    const summary = summarizeBacktest(backtestHistory(history, options));
    expect(summary).toMatchObject({
      count: 3,
      meanAbsWeightError: 1.667,
      withinOneStep: 1,
      upCalls: 3,
      upFollowed: 2,
      upMissed: 1,
      upMissRate: 0.5,
    });
  });

  it("summarizes nothing as nulls", () => {
    expect(summarizeBacktest([])).toMatchObject({
      count: 0,
      meanAbsWeightError: null,
      withinOneStep: null,
      upMissRate: null,
    });
  });
});

describe("DprSuggestion", () => {
  const info = {
    exerciseId: "bench",
    decision: {
      call: "hold" as const,
      weight: 185,
      previousWeight: 185,
      targetReps: 7,
      reason: "x",
      streak: 0,
    },
    repRange: range,
    increment: 5,
    rpeCap: 8,
    e1rm: 240,
    e1rmBand: { low: 230, high: 250 },
    uncertain: false,
  };

  it("keeps the call, weight, target, cap, range, preset and engine version", () => {
    expect(dprSuggestionFrom(info, "moderate")).toEqual({
      call: "hold",
      weight: 185,
      targetReps: 7,
      rpeCap: 8,
      repRange: range,
      preset: "moderate",
      version: DPR_ENGINE_VERSION,
      e1rm: 240,
      uncertain: false,
    });
  });

  it("round-trips through JSON and rejects anything else", () => {
    const suggestion = dprSuggestionFrom(info, "aggressive");
    expect(parseDprSuggestion(JSON.parse(JSON.stringify(suggestion)))).toEqual(suggestion);
    expect(parseDprSuggestion(null)).toBeNull();
    expect(parseDprSuggestion({ ...suggestion, call: "boost" })).toBeNull();
    expect(parseDprSuggestion({ ...suggestion, repRange: null })).toBeNull();
    expect(parseDprSuggestion({ ...suggestion, preset: "wild" })).toBeNull();
  });
});

describe("backtestExport", () => {
  const stamp = (n: number) => day(n).toISOString();
  function exportOf(dprSuggestion: unknown) {
    const days = [0, 3, 6];
    return {
      app: "jim",
      settings: {
        units: "lb",
        dprAggressiveness: "moderate",
        dprDefaultRepLow: 6,
        dprDefaultRepHigh: 8,
      },
      sessions: days.map((n) => ({
        id: `s${n}`,
        routineId: null,
        startedAt: stamp(n),
        endedAt: stamp(n),
        intensity: null,
      })),
      sessionExercises: days.map((n) => ({
        id: `se${n}`,
        sessionId: `s${n}`,
        exerciseId: "bench",
        dprSuggestion: n === 6 ? dprSuggestion : null,
      })),
      sets: days.flatMap((n) =>
        [0, 1, 2].map((i) => ({
          id: `set${n}-${i}`,
          sessionExerciseId: `se${n}`,
          setIndex: i,
          kind: "working",
          weight: n === 6 ? "105.00" : "100.00",
          reps: 8,
          rpe: "7.5",
        })),
      ),
      routines: [],
      routineExercises: [],
    };
  }

  it("replays the engine and scores the stored suggestions", () => {
    const stored = {
      call: "increase",
      weight: 105,
      targetReps: 6,
      rpeCap: 8,
      repRange: range,
      preset: "moderate",
      version: 1,
    };
    const report = backtestExport(exportOf(stored));
    expect(report).toMatchObject({ units: "lb", preset: "moderate", increment: 5 });
    expect(report.replay.count).toBe(2);
    expect(report.stored).toMatchObject({ count: 1, meanAbsWeightError: 0, withinOneStep: 1 });
  });

  it("replays v2 profiles for lifts with a tier, or the v1 rules on request (issue #908)", () => {
    const data = {
      ...exportOf(null),
      settings: {
        units: "lb",
        dprDefaultRepLow: 6,
        dprDefaultRepHigh: 8,
        dprTierOverrides: { bench: "accessory" },
      },
    };
    const v2 = backtestExport(data);
    const v1 = backtestExport(data, { engine: "v1" });
    expect(v2.engine).toBe("v2");
    expect(v1.engine).toBe("v1");
    // 100 × 8 @ 7.5 tops v1's 6–8 range (UP to 105) but sits low in the accessory 10–20.
    expect(v1.replay.upCalls).toBeGreaterThan(0);
    expect(v2.replay.upCalls).toBe(0);
  });

  it("has no stored scores for workouts logged before suggestions were kept", () => {
    expect(backtestExport(exportOf(null)).stored.count).toBe(0);
  });

  it("refuses a file that isn't a Jim export", () => {
    expect(() => backtestExport({ app: "other" })).toThrow("Not a Jim data export.");
  });
});
