import { describe, expect, it } from "vitest";
import type { DprSet } from "../decide";
import { hasRecordedWeight, programExerciseIds, prpFocusOptions } from "../focus-candidates";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const set = (kind: DprSet["kind"], weight: number | null): DprSet => ({
  kind,
  weight,
  reps: 8,
  rpe: null,
});
const entry = (exerciseId: string, sets: DprSet[]) => ({ exerciseId, sets });

describe("hasRecordedWeight", () => {
  it("needs a working set logged with a weight", () => {
    const history = [
      entry("warm", [set("warmup", 95)]),
      entry("empty", [set("working", null), set("working", 0)]),
      entry("bench", [set("warmup", 95), set("working", 185)]),
    ];
    expect(hasRecordedWeight(history, "bench")).toBe(true);
    expect(hasRecordedWeight(history, "warm")).toBe(false);
    expect(hasRecordedWeight(history, "empty")).toBe(false);
    expect(hasRecordedWeight(history, "never")).toBe(false);
  });
});

describe("programExerciseIds", () => {
  const live = { deletedAt: null };
  it("lists each exercise once, in program then routine order", () => {
    const steps = [
      { programId: "p", routineId: "b", position: 1, ...live },
      { programId: "p", routineId: null, position: 2, ...live },
      { programId: "p", routineId: "a", position: 0, ...live },
      { programId: "p", routineId: "gone", position: 3, deletedAt: day(0) },
      { programId: "other", routineId: "c", position: 0, ...live },
    ];
    const items = [
      { routineId: "a", exerciseId: "squat", position: 1, ...live },
      { routineId: "a", exerciseId: "bench", position: 0, ...live },
      { routineId: "a", exerciseId: "removed", position: 2, deletedAt: day(0) },
      { routineId: "b", exerciseId: "deadlift", position: 0, ...live },
      { routineId: "b", exerciseId: "bench", position: 1, ...live },
      { routineId: "c", exerciseId: "curl", position: 0, ...live },
      { routineId: "gone", exerciseId: "row", position: 0, ...live },
    ];
    expect(programExerciseIds("p", steps, items)).toEqual(["bench", "squat", "deadlift"]);
  });
});

describe("prpFocusOptions", () => {
  const exercises = Array.from({ length: 14 }, (_, i) => ({
    id: `ex${i}`,
    name: `Exercise ${i}`,
    trackingType: i === 13 ? "time" : "weight_reps",
  }));

  it("offers every weighted program lift with a recorded weight, past the top 10", () => {
    // ex0..ex9 are the recent top 10; ex10..ex13 are in the program, used once long ago.
    const usageRows = exercises.slice(0, 10).flatMap((exercise, i) =>
      Array.from({ length: 10 - i }, (_, s) => ({
        exerciseId: exercise.id,
        sessionId: `s${s}`,
        startedAt: day(100 - s),
      })),
    );
    const history = [
      entry("ex0", [set("working", 100)]),
      entry("ex10", [set("working", 50)]),
      entry("ex11", [set("working", 60)]),
      entry("ex12", [set("warmup", 20)]),
      entry("ex13", [set("working", 10)]),
    ];
    const options = prpFocusOptions({
      history,
      usageRows,
      exercises,
      programExerciseIds: ["ex11", "ex0", "ex12", "ex13", "ex10", "missing"],
      now: day(100),
    });
    const ids = options.map((exercise) => exercise.id);
    // Program lifts first, in program order; ex12 has no recorded weight, ex13 isn't weighted.
    expect(ids.slice(0, 3)).toEqual(["ex11", "ex0", "ex10"]);
    expect(ids).toHaveLength(12);
    expect(ids).not.toContain("ex12");
    expect(ids).not.toContain("ex13");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("falls back to the recent top lifts with no program", () => {
    const options = prpFocusOptions({
      history: [],
      usageRows: [{ exerciseId: "ex3", sessionId: "s", startedAt: day(99) }],
      exercises,
      programExerciseIds: [],
      now: day(100),
    });
    expect(options.map((exercise) => exercise.id)).toEqual(["ex3"]);
  });
});
