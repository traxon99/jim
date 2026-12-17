import { describe, expect, it } from "vitest";
import type { DprHistoryEntry } from "../decide";
import { callForLift } from "../lift-status";
import {
  EMPTY_PLATEAU_CONFIG,
  type PlateauExercise,
  activePlateauStep,
  applyPlateauChange,
  applyPlateauRanges,
  closeVariant,
  isValidPlateauConfig,
  lastWorkingSetCount,
  parsePlateauConfig,
  plateauCallFor,
  plateauExtraSets,
  plateauRange,
  plateauReturning,
  plateauStepEnd,
  plateauSuggestion,
  plateauTempo,
  plateauWorkoutLift,
} from "../plateau";
import type { DprSnapshot } from "../snapshot";

const dayKeyOf = (date: Date) => date.toISOString().slice(0, 10);
const at = (day: string) => new Date(`${day}T12:00:00Z`);

const bench: PlateauExercise = {
  id: "bench",
  slug: "barbell-bench-press",
  name: "Barbell Bench Press",
  equipment: "barbell",
  mechanic: "compound",
  category: "strength",
  trackingType: "weight_reps",
  primaryMuscles: ["chest"],
  secondaryMuscles: ["triceps", "shoulders"],
};
const closeGrip: PlateauExercise = {
  ...bench,
  id: "close-grip",
  slug: "close-grip-bench-press",
  name: "Close-Grip Bench Press",
  primaryMuscles: ["chest", "triceps"],
};
const dbBench: PlateauExercise = {
  ...bench,
  id: "db-bench",
  slug: "dumbbell-bench-press",
  name: "Dumbbell Bench Press",
  equipment: "dumbbell",
};
const fly: PlateauExercise = {
  ...bench,
  id: "fly",
  slug: "cable-fly",
  name: "Cable Fly",
  equipment: "cable",
  mechanic: "isolation",
};
const row: PlateauExercise = {
  ...bench,
  id: "row",
  slug: "barbell-row",
  name: "Barbell Row",
  primaryMuscles: ["middle back"],
};
const catalog = [bench, closeGrip, dbBench, fly, row];

const stalled = { stalled: true };
const suggest = (overrides: Partial<Parameters<typeof plateauSuggestion>[0]> = {}) =>
  plateauSuggestion({
    config: EMPTY_PLATEAU_CONFIG,
    lift: bench,
    tier: "main",
    signal: stalled,
    repRange: { low: 8, high: 10 },
    tempo: null,
    catalog,
    today: "2026-03-02",
    ...overrides,
  });

describe("plateau rungs (#914)", () => {
  it("swings a compound's range between heavy and moderate, an accessory's between 8–12 and 15–20", () => {
    expect(plateauRange({ low: 8, high: 10 }, "main")).toEqual({ low: 4, high: 6 });
    expect(plateauRange({ low: 3, high: 6 }, "main")).toEqual({ low: 8, high: 10 });
    expect(plateauRange({ low: 10, high: 20 }, "accessory")).toEqual({ low: 8, high: 12 });
    expect(plateauRange({ low: 8, high: 12 }, "accessory")).toEqual({ low: 15, high: 20 });
  });

  it("pauses main squats and presses, never deadlifts or secondary lifts", () => {
    expect(plateauTempo(bench, "main")).toBe("3-2-X");
    expect(plateauTempo({ name: "Barbell Back Squat", mechanic: "compound" }, "main")).toBe(
      "3-2-X",
    );
    expect(plateauTempo({ name: "Barbell Deadlift", mechanic: "compound" }, "main")).toBeNull();
    expect(plateauTempo(dbBench, "secondary")).toBeNull();
  });

  it("picks a close variant: same pattern and main muscle, Liked first, never Disliked", () => {
    expect(closeVariant({ lift: bench, catalog, today: "2026-03-02" })?.id).toBe("close-grip");
    const liked = new Map([["dumbbell-bench-press", "like" as const]]);
    expect(
      closeVariant({ lift: bench, catalog, preferences: liked, today: "2026-03-02" })?.id,
    ).toBe("db-bench");
    const disliked = new Map([["close-grip-bench-press", "dislike" as const]]);
    expect(
      closeVariant({ lift: bench, catalog, preferences: disliked, today: "2026-03-02" })?.id,
    ).toBe("db-bench");
    // The block's other lifts and an exercise an injury rule keeps out are skipped.
    const injury = {
      id: "i",
      area: "shoulder",
      side: null,
      startedOn: "2026-02-01",
      healedOn: null,
      deletedAt: null,
      exerciseRules: [{ exerciseId: "close-grip", effect: "avoid" }],
    };
    expect(
      closeVariant({
        lift: bench,
        catalog,
        injuries: [injury],
        exclude: new Set(["db-bench"]),
        today: "2026-03-02",
      }),
    ).toBeNull();
  });

  it("prefers the user's clone over the catalog row it copies", () => {
    const clone = { ...closeGrip, id: "my-close-grip", ownerId: "u" };
    expect(
      closeVariant({ lift: bench, catalog: [...catalog, clone], today: "2026-03-02" })?.id,
    ).toBe("my-close-grip");
  });
});

describe("plateauSuggestion (#914)", () => {
  it("suggests nothing for a lift that isn't stalled", () => {
    expect(suggest({ signal: { stalled: false } })).toEqual({
      suggestion: null,
      hold: "not_stalled",
    });
  });

  it("starts with the rep range, then goes down the ladder past what was tried", () => {
    expect(suggest().suggestion).toMatchObject({ rung: "range", range: { low: 4, high: 6 } });
    const tried = applyPlateauChange(
      EMPTY_PLATEAU_CONFIG,
      { accept: suggest().suggestion as never },
      "2026-01-01",
    );
    // Ended Jan 29, settled 3 weeks later.
    expect(suggest({ config: tried, today: "2026-02-10" }).hold).toBe("settling");
    expect(suggest({ config: tried, today: "2026-02-20" }).suggestion).toMatchObject({
      rung: "variant",
      variant: { id: "close-grip", name: "Close-Grip Bench Press" },
    });
  });

  it("puts a rung off for two weeks on Not now, then offers the next", () => {
    const snoozed = applyPlateauChange(
      EMPTY_PLATEAU_CONFIG,
      { snooze: "bench", rung: "range" },
      "2026-03-02",
    );
    expect(suggest({ config: snoozed, today: "2026-03-10" }).hold).toBe("snoozed");
    expect(suggest({ config: snoozed, today: "2026-03-16" }).suggestion?.rung).toBe("variant");
  });

  it("skips rungs that don't fit and wraps round", () => {
    const config = applyPlateauChange(
      EMPTY_PLATEAU_CONFIG,
      { snooze: "row", rung: "variant" },
      "2026-01-01",
    );
    // A secondary row: no variant in the catalog, no tempo rung, so volume.
    const result = suggest({ config, lift: row, tier: "secondary" });
    expect(result.suggestion).toMatchObject({ rung: "volume", extraSets: 1 });
  });

  it("skips the volume rung for a lift already at the 4-set cap (#964)", () => {
    const config = applyPlateauChange(
      EMPTY_PLATEAU_CONFIG,
      { snooze: "row", rung: "variant" },
      "2026-01-01",
    );
    expect(suggest({ config, lift: row, tier: "secondary", workingSets: 3 }).suggestion?.rung).toBe(
      "volume",
    );
    expect(suggest({ config, lift: row, tier: "secondary", workingSets: 4 }).suggestion?.rung).toBe(
      "range",
    );
  });

  it("counts the lift's latest session's working sets, warm-ups and calibration left out", () => {
    const set = (kind: "working" | "warmup" | "failure", calibration = false) => ({
      kind,
      weight: 100,
      reps: 5,
      rpe: 9,
      calibration,
    });
    const history = [
      { exerciseId: "row", date: new Date("2026-02-01"), sets: [set("working")] },
      {
        exerciseId: "row",
        date: new Date("2026-02-08"),
        sets: [set("warmup"), set("working", true), set("working"), set("working"), set("failure")],
      },
      { exerciseId: "bench", date: new Date("2026-02-09"), sets: [set("working")] },
    ];
    expect(lastWorkingSetCount(history, "row")).toBe(3);
    expect(lastWorkingSetCount(history, "squat")).toBeNull();
  });

  it("holds while a rung runs", () => {
    const config = applyPlateauChange(
      EMPTY_PLATEAU_CONFIG,
      { accept: suggest().suggestion as never },
      "2026-03-02",
    );
    expect(suggest({ config, today: "2026-03-09" }).hold).toBe("active");
  });
});

describe("running a rung (#914)", () => {
  const variantStep = applyPlateauChange(
    EMPTY_PLATEAU_CONFIG,
    {
      accept: {
        exerciseId: "bench",
        rung: "variant",
        weeks: 3,
        range: null,
        variant: { id: "close-grip", name: "Close-Grip Bench Press" },
        tempo: null,
        extraSets: null,
      },
    },
    "2026-03-02",
  );

  it("runs its weeks, then ends; End stops it early and undoes a same-day accept", () => {
    const step = variantStep.steps[0];
    expect(step && plateauStepEnd(step)).toBe("2026-03-23");
    expect(activePlateauStep(variantStep, "bench", "2026-03-22")).not.toBeNull();
    expect(activePlateauStep(variantStep, "bench", "2026-03-23")).toBeNull();
    const ended = applyPlateauChange(variantStep, { end: "bench" }, "2026-03-10");
    expect(activePlateauStep(ended, "bench", "2026-03-10")).toBeNull();
    expect(ended.steps[0]?.endedOn).toBe("2026-03-10");
    expect(applyPlateauChange(variantStep, { end: "bench" }, "2026-03-02").steps).toEqual([]);
  });

  it("swaps the variant into workouts and seeds its call from the original", () => {
    expect(plateauWorkoutLift(variantStep, "bench", "2026-03-05")).toEqual({
      exerciseId: "close-grip",
    });
    expect(
      plateauCallFor({
        config: variantStep,
        exerciseId: "close-grip",
        history: [],
        dayKeyOf,
        today: "2026-03-05",
      }),
    ).toEqual({ seedFrom: "bench" });
  });

  it("asks for a calibration set on the first sessions back", () => {
    const back = (history: Pick<DprHistoryEntry, "exerciseId" | "date" | "sets">[]) =>
      plateauReturning({
        config: variantStep,
        exerciseId: "bench",
        history,
        dayKeyOf,
        today: "2026-03-30",
      });
    expect(back([])).toBe(true);
    const session = (day: string, calibration = false) => ({
      exerciseId: "bench",
      date: at(day),
      sets: [{ kind: "working" as const, weight: 200, reps: 5, rpe: 8, calibration }],
    });
    expect(back([session("2026-03-25")])).toBe(true);
    expect(back([session("2026-03-25", true)])).toBe(false);
    expect(back([session("2026-03-25"), session("2026-03-28")])).toBe(false);
  });

  it("adds the volume rung's set and sets the tempo rung's tempo", () => {
    const config = parsePlateauConfig({
      steps: [
        {
          exerciseId: "bench",
          rung: "volume",
          startedOn: "2026-03-02",
          weeks: 4,
          extraSets: 1,
        },
        {
          exerciseId: "squat",
          rung: "tempo",
          startedOn: "2026-03-02",
          weeks: 4,
          tempo: "32x",
        },
      ],
    });
    expect(plateauExtraSets(config, "bench", "2026-03-03")).toBe(1);
    expect(plateauWorkoutLift(config, "squat", "2026-03-03")).toEqual({
      exerciseId: "squat",
      tempo: "3-2-X",
    });
  });

  it("re-keys a range rung's sessions to its range", () => {
    const config = applyPlateauChange(
      EMPTY_PLATEAU_CONFIG,
      { accept: suggest().suggestion as never },
      "2026-03-02",
    );
    const entry = (day: string): DprHistoryEntry => ({
      exerciseId: "bench",
      repRange: { low: 8, high: 10 },
      date: at(day),
      sets: [],
    });
    const snapshot = applyPlateauRanges(
      { history: [entry("2026-02-25"), entry("2026-03-04")] },
      config,
      dayKeyOf,
    );
    expect(snapshot.history.map((e) => e.repRange)).toEqual([
      { low: 8, high: 10 },
      { low: 4, high: 6 },
    ]);
  });
});

describe("the config (#914)", () => {
  it("drops malformed entries and validates a PATCH", () => {
    expect(
      parsePlateauConfig({
        steps: [
          { exerciseId: "a", rung: "range", startedOn: "2026-01-01", weeks: 9, range: null },
          { exerciseId: "a", rung: "range", startedOn: "2026-01-01", weeks: 4 },
        ],
        snoozes: [{ exerciseId: "a", rung: "nope", on: "2026-01-01" }],
      }),
    ).toEqual(EMPTY_PLATEAU_CONFIG);
    expect(isValidPlateauConfig({ steps: [{ rung: "range" }] })).toBe(false);
    expect(isValidPlateauConfig([])).toBe(false);
    expect(
      isValidPlateauConfig({ snoozes: [{ exerciseId: "a", rung: "tempo", on: "2026-01-01" }] }),
    ).toBe(true);
  });
});

describe("callForLift on a rung (#914)", () => {
  const sessions = ["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"].map((day) => ({
    exerciseId: "bench",
    repRange: { low: 8, high: 10 },
    date: at(day),
    sets: [1, 2, 3].map(() => ({ kind: "working" as const, weight: 185, reps: 8, rpe: 8 })),
  }));
  const snapshot: DprSnapshot = {
    history: sessions,
    routineRanges: [],
    usageRows: [],
    firstSessionAt: at("2026-02-02"),
    completedSessionCount: 4,
  };
  const settings = {
    units: "lb" as const,
    aggressiveness: "moderate" as const,
    increments: {},
    defaultRange: { low: 8, high: 10 },
  };

  it("runs the rung's range, starting from the lift's e1RM", () => {
    const call = callForLift({
      snapshot,
      exerciseId: "bench",
      equipment: "barbell",
      settings,
      plateau: { repRange: { low: 4, high: 6 } },
      now: at("2026-03-02"),
    });
    expect(call.repRange).toEqual({ low: 4, high: 6 });
    // ~8 reps at 185 is ~235 e1RM: 4 reps at RPE 8 is well above 185.
    expect(call.decision.weight).toBeGreaterThan(195);
  });

  it("seeds a variant from a share of the original's e1RM", () => {
    const own = callForLift({
      snapshot,
      exerciseId: "bench",
      equipment: "barbell",
      settings,
      now: at("2026-03-02"),
    });
    const variant = callForLift({
      snapshot,
      exerciseId: "close-grip",
      equipment: "barbell",
      settings,
      plateau: { seedFrom: "bench" },
      now: at("2026-03-02"),
    });
    expect(variant.decision.weight).not.toBeNull();
    expect(variant.decision.weight as number).toBeLessThan(own.decision.weight as number);
    expect(variant.decision.weight as number).toBeGreaterThan(140);
  });
});
