import { describe, expect, it } from "vitest";
import type { DprDecision } from "../decide";
import { HELD_RPE_CAP, applyHeld, rotationHolds } from "../held";
import { callForLift } from "../lift-status";
import { applyRotationChange } from "../rotation";
import type { DprSnapshot } from "../snapshot";

const range = { low: 6, high: 8 };
const decision = (patch: Partial<DprDecision>): DprDecision => ({
  call: "increase",
  weight: 205,
  previousWeight: 200,
  targetReps: 6,
  reason: "Hit 3×8 @ RPE 8",
  streak: 2,
  last: { date: new Date("2026-01-01"), weight: 200, sets: 3, reps: 7, rpe: 8 },
  ...patch,
});

describe("applyHeld", () => {
  it("turns UP into STAY at the weight it was judged from, reps from last time", () => {
    expect(applyHeld(decision({}), range)).toMatchObject({
      call: "hold",
      weight: 200,
      targetReps: 7,
      streak: 0,
    });
  });

  it("keeps the rep target inside the range", () => {
    const high = decision({ last: { date: new Date(), weight: 200, sets: 3, reps: 15, rpe: 7 } });
    expect(applyHeld(high, range).targetReps).toBe(8);
    const none = decision({ last: null });
    expect(applyHeld(none, range).targetReps).toBe(6);
  });

  it("doesn't take reps from a lighter last session (issue #938)", () => {
    const lighter = decision({
      call: "hold",
      weight: 185,
      previousWeight: 185,
      targetReps: 7,
      last: { date: new Date(), weight: 135, sets: 3, reps: 8, rpe: 6 },
    });
    expect(applyHeld(lighter, range)).toMatchObject({ weight: 185, targetReps: 7 });
  });

  it("gives a plain hold a rep target and says it's held", () => {
    const held = applyHeld(decision({ call: "hold", weight: 200, targetReps: null }), range);
    expect(held).toMatchObject({ call: "hold", weight: 200, targetReps: 7 });
    expect(held.reason).toMatch(/Held/);
  });

  it("leaves DOWN, EASE, light and needs-RPE calls alone", () => {
    for (const call of ["deload", "reenter", "light", "insufficient"] as const) {
      const d = decision({ call });
      expect(applyHeld(d, range)).toBe(d);
    }
  });
});

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const snapshot: DprSnapshot = {
  history: [0, 7, 14].map((n) => ({
    exerciseId: "bench",
    repRange: range,
    date: day(n),
    sets: [0, 1, 2].map(() => ({ kind: "working" as const, weight: 200, reps: 8, rpe: 7.5 })),
  })),
  routineRanges: [],
  usageRows: [],
  firstSessionAt: null,
  completedSessionCount: 3,
};
const base = {
  snapshot,
  exerciseId: "bench",
  equipment: "barbell",
  settings: {
    units: "lb" as const,
    aggressiveness: "moderate" as const,
    increments: {},
    defaultRange: range,
  },
  now: day(21),
};

describe("callForLift with a held lift", () => {
  it("calls UP when pushed and STAY at the same weight when held", () => {
    const pushed = callForLift(base);
    expect(pushed.decision.call).toBe("increase");
    expect(pushed.held).toBe(false);

    const held = callForLift({ ...base, held: true });
    expect(held.held).toBe(true);
    expect(held.decision).toMatchObject({ call: "hold", weight: 200 });
    expect(held.rpeCap).toBeLessThanOrEqual(HELD_RPE_CAP);
    expect(held.decision.targetReps).toBeGreaterThanOrEqual(range.low);
    expect(held.decision.targetReps).toBeLessThanOrEqual(range.high);
  });

  it("a deload week overrides holding a lift", () => {
    const block = { startedAt: day(14), weeks: 4, endsAt: day(28), status: "deload" as const };
    const held = callForLift({ ...base, held: true, block });
    expect(held.deloadWeek).toBe(true);
    expect(held.decision.reason).toBe("Deload week");
    expect(held.held).toBe(false);
  });
});

describe("applyRotationChange", () => {
  const empty = { count: null, pins: [], skips: [] };
  it("pins and unpins once", () => {
    const pinned = applyRotationChange(empty, { pin: "a" }, "2026-01-04");
    expect(applyRotationChange(pinned, { pin: "a" }, "2026-01-04").pins).toEqual(["a"]);
    expect(applyRotationChange(pinned, { unpin: "a" }, "2026-01-04").pins).toEqual([]);
  });

  it("skips one week, drops past skips, and sets the count", () => {
    const old = { ...empty, skips: [{ exerciseId: "a", week: "2025-12-28" }] };
    const next = applyRotationChange(old, { skip: "b", week: "2026-01-04" }, "2026-01-04");
    expect(next.skips).toEqual([{ exerciseId: "b", week: "2026-01-04" }]);
    expect(
      applyRotationChange(next, { unskip: "b", week: "2026-01-04" }, "2026-01-04").skips,
    ).toEqual([]);
    expect(applyRotationChange(next, { count: 3 }, "2026-01-04").count).toBe(3);
    expect(
      applyRotationChange({ ...next, count: 3 }, { count: null }, "2026-01-04").count,
    ).toBeNull();
  });
});

describe("rotationHolds", () => {
  it("holds a held or skipped lift, not a pushed one or one with no weight yet", () => {
    expect(rotationHolds({ pushed: false, reason: "held" })).toBe(true);
    expect(rotationHolds({ pushed: false, reason: "skipped" })).toBe(true);
    expect(rotationHolds({ pushed: true, reason: "rotation" })).toBe(false);
    expect(rotationHolds({ pushed: false, reason: "no_weight" })).toBe(false);
    expect(rotationHolds(undefined)).toBe(false);
  });
});
