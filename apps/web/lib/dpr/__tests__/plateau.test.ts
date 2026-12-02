import { describe, expect, it } from "vitest";
import { plateauLine, plateauRungLabel } from "../plateau";

const none = { range: null, tempo: null, extraSets: null, variantName: null };

describe("plateau labels (issue #914)", () => {
  it("names each rung in a few words", () => {
    expect(plateauRungLabel({ ...none, rung: "range", range: { low: 4, high: 6 } })).toBe(
      "4–6 reps",
    );
    expect(plateauRungLabel({ ...none, rung: "variant", variantName: "Close-Grip Bench" })).toBe(
      "Close-Grip Bench",
    );
    expect(plateauRungLabel({ ...none, rung: "tempo", tempo: "3-2-X" })).toBe("3-2-X tempo");
    expect(plateauRungLabel({ ...none, rung: "volume", extraSets: 1 })).toBe("+1 set");
    expect(plateauRungLabel({ ...none, rung: "volume", extraSets: 2 })).toBe("+2 sets");
  });

  it("shows a suggestion's weeks", () => {
    expect(
      plateauLine({
        active: null,
        suggestion: {
          exerciseId: "bench",
          rung: "range",
          weeks: 4,
          range: { low: 4, high: 6 },
          variant: null,
          tempo: null,
          extraSets: null,
        },
      }),
    ).toBe("4–6 reps · 4 wk");
  });
});
