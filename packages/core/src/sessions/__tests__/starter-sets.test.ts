import { describe, expect, it } from "vitest";
import { isValidDefaultSetCount, starterSets } from "../starter-sets";

describe("starterSets", () => {
  it("plans the default set count with a rep range by lift type", () => {
    expect(starterSets({ mechanic: "compound", trackingType: "weight_reps" }, 3)).toEqual({
      sets: 3,
      reps: { low: 8, high: 12 },
    });
    expect(starterSets({ mechanic: "isolation", trackingType: "weight_reps" }, 4)).toEqual({
      sets: 4,
      reps: { low: 10, high: 15 },
    });
    expect(starterSets({ mechanic: null, trackingType: "bodyweight" }, 3).reps).toEqual({
      low: 10,
      high: 15,
    });
  });

  it("gives no reps to a lift that is timed", () => {
    expect(starterSets({ mechanic: "isolation", trackingType: "time" }, 3)).toEqual({
      sets: 3,
      reps: null,
    });
  });
});

describe("isValidDefaultSetCount", () => {
  it("takes whole numbers from 1 to 10", () => {
    expect([1, 3, 10].every(isValidDefaultSetCount)).toBe(true);
    expect([0, 11, 2.5, "3", null].some(isValidDefaultSetCount)).toBe(false);
  });
});
