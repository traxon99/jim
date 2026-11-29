import { describe, expect, it } from "vitest";
import {
  isFocusExerciseComplete,
  resolveFocusedExerciseIndex,
  resolveNextSetExerciseIndex,
} from "../focus-exercise";

describe("resolveFocusedExerciseIndex", () => {
  it("lands on 0 when there are no exercises", () => {
    expect(resolveFocusedExerciseIndex([])).toBe(0);
  });

  it("picks the first exercise with no sets logged yet when there's no target", () => {
    const candidates = [
      { loggedSetCount: 1, targetSetCount: null },
      { loggedSetCount: 0, targetSetCount: null },
      { loggedSetCount: 0, targetSetCount: null },
    ];
    expect(resolveFocusedExerciseIndex(candidates)).toBe(1);
  });

  it("picks the first exercise still short of its target set count", () => {
    const candidates = [
      { loggedSetCount: 5, targetSetCount: 5 },
      { loggedSetCount: 2, targetSetCount: 5 },
      { loggedSetCount: 0, targetSetCount: 5 },
    ];
    expect(resolveFocusedExerciseIndex(candidates)).toBe(1);
  });

  it("falls back to the last exercise once everything is at or past target", () => {
    const candidates = [
      { loggedSetCount: 5, targetSetCount: 5 },
      { loggedSetCount: 6, targetSetCount: 5 },
    ];
    expect(resolveFocusedExerciseIndex(candidates)).toBe(1);
  });
});

describe("isFocusExerciseComplete", () => {
  it("needs one logged set when there's no target", () => {
    expect(isFocusExerciseComplete({ loggedSetCount: 0, targetSetCount: null })).toBe(false);
    expect(isFocusExerciseComplete({ loggedSetCount: 1, targetSetCount: null })).toBe(true);
  });

  it("needs the target set count when one is set", () => {
    expect(isFocusExerciseComplete({ loggedSetCount: 2, targetSetCount: 3 })).toBe(false);
    expect(isFocusExerciseComplete({ loggedSetCount: 3, targetSetCount: 3 })).toBe(true);
    expect(isFocusExerciseComplete({ loggedSetCount: 4, targetSetCount: 3 })).toBe(true);
  });
});

describe("resolveNextSetExerciseIndex", () => {
  // Warm-up a1 left a set short, bench done, rows started, curls untouched.
  const lifts = [
    { id: "warmup", loggedSetCount: 1, targetSetCount: 2 },
    { id: "bench", loggedSetCount: 3, targetSetCount: 3 },
    { id: "row", loggedSetCount: 1, targetSetCount: 3 },
    { id: "curl", loggedSetCount: 0, targetSetCount: 3 },
  ];

  it("cues the lift just given a tempo mid-workout, not an unfinished earlier one", () => {
    expect(resolveNextSetExerciseIndex(lifts, { hintId: "curl", lastLoggedId: "row" })).toBe(3);
  });

  it("stays on the lift last logged to while it has sets left", () => {
    expect(resolveNextSetExerciseIndex(lifts, { hintId: null, lastLoggedId: "row" })).toBe(2);
  });

  it("moves past an unfinished earlier lift once the last one is done", () => {
    expect(resolveNextSetExerciseIndex(lifts, { hintId: "bench", lastLoggedId: "bench" })).toBe(2);
  });

  it("falls back to the first unfinished lift before anything is logged", () => {
    expect(resolveNextSetExerciseIndex(lifts, { hintId: null, lastLoggedId: null })).toBe(0);
  });
});
