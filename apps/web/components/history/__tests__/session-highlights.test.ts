import { setValueText } from "@/components/history/session-highlights";
import type { SessionDetailSet } from "@/lib/history/session-detail-entries";
import { describe, expect, it } from "vitest";

const base: SessionDetailSet = {
  id: "s",
  setIndex: 0,
  kind: "working",
  weight: null,
  reps: null,
  durationSeconds: null,
  distance: null,
  rpe: null,
  restSeconds: null,
  restTargetSeconds: null,
  prKinds: [],
};

describe("setValueText (#956)", () => {
  it("shows weight × reps without the unit", () => {
    expect(setValueText({ ...base, weight: 1225, reps: 5 }, "lb")).toBe("1,225 × 5");
  });
  it("shows bodyweight sets as reps", () => {
    expect(setValueText({ ...base, reps: 12 }, "lb")).toBe("12 reps");
  });
  it("falls back to a dash for an empty set", () => {
    expect(setValueText(base, "kg")).toBe("—");
  });
});
