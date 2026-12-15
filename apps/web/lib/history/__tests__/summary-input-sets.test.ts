import { summarizeSession } from "@jim/core";
import { describe, expect, it } from "vitest";
import { summaryInputSets } from "../session-detail-entries";

const set = (
  weight: number | null,
  reps: number | null,
  kind: "working" | "warmup" = "working",
) => ({
  weight,
  reps,
  kind,
});

describe("summaryInputSets (issue #960)", () => {
  const groups = [
    { isWarmup: true, sets: [set(20, 30), set(20, 30)] },
    { isWarmup: false, sets: [set(60, 10, "warmup"), set(100, 5), set(100, 5)] },
  ];

  it("leaves out sets of warm-up exercises", () => {
    expect(summaryInputSets(groups)).toHaveLength(3);
  });

  it("keeps hero volume and set count to working sets only", () => {
    const start = new Date("2026-03-20T10:00:00Z");
    const summary = summarizeSession(
      summaryInputSets(groups),
      start,
      new Date(start.getTime() + 60_000),
    );
    expect(summary.totalVolume).toBe(1000);
    expect(summary.setCount).toBe(2);
  });
});
