import { afterEach, describe, expect, it, vi } from "vitest";
import { callCounts, phaseProgress, rotationWord, sparklinePoints } from "../overview";
import { rotationModeOf, setRotationMode } from "../rotation";

const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n, 12));

describe("Progression summary (issue #980)", () => {
  it("counts calls in a fixed order and skips calls nobody got", () => {
    expect(callCounts(["insufficient", "increase", "hold", "insufficient"])).toEqual([
      { call: "increase", count: 1 },
      { call: "hold", count: 1 },
      { call: "insufficient", count: 2 },
    ]);
    expect(callCounts([])).toEqual([]);
  });

  it("runs a fixed block's strip over its weeks", () => {
    const progress = phaseProgress({
      now: day(14),
      target: day(56),
      block: { weeks: 8, week: 3 },
      deload: null,
    });
    expect(progress).toMatchObject({ weeks: 8, done: 3, endsInDeload: false, daysLeft: 42 });
    expect(progress.fraction).toBeCloseTo(0.25);
  });

  it("runs a phase's strip to its deload week", () => {
    const progress = phaseProgress({
      now: day(0),
      target: day(33),
      block: null,
      deload: { everyWeeks: 4, weeksSince: 0 },
    });
    expect(progress).toMatchObject({ weeks: 5, done: 1, endsInDeload: true, daysLeft: 33 });
  });

  it("never counts below zero days or fills the deload segment", () => {
    const progress = phaseProgress({
      now: day(40),
      target: day(33),
      block: null,
      deload: { everyWeeks: 4, weeksSince: 9 },
    });
    expect(progress.daysLeft).toBe(0);
    expect(progress.done).toBe(4);
    expect(progress.fraction).toBe(1);
  });
});

describe("rotation word (issue #980)", () => {
  it("says Pushed or Held from the rotation, and nothing for a lift with no weight", () => {
    expect(rotationWord({ pushed: true, reason: "rotation" })).toBe("Pushed");
    expect(rotationWord({ pushed: false, reason: "held" })).toBe("Held");
    expect(rotationWord({ pushed: false, reason: "no_weight" })).toBeNull();
    expect(rotationWord(null)).toBeNull();
  });
});

describe("sparkline", () => {
  it("draws oldest to newest inside the box", () => {
    const line = sparklinePoints(
      [
        { date: day(7), e1rm: 110 },
        { date: day(0), e1rm: 100 },
      ],
      44,
      30,
    );
    expect(line).toEqual({
      xy: [
        [3, 27],
        [41, 3],
      ],
      last: { x: 41, y: 3 },
    });
  });

  it("needs two points", () => {
    expect(sparklinePoints([{ date: day(0), e1rm: 100 }], 44, 30)).toBeNull();
  });
});

describe("rotation mode (issue #980)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads pinned as Push, skipped as Hold, else Auto", () => {
    expect(rotationModeOf({ pushed: true, pinned: true, skipped: false })).toBe("push");
    expect(rotationModeOf({ pushed: false, pinned: false, skipped: true })).toBe("hold");
    expect(rotationModeOf({ pushed: true, pinned: false, skipped: false })).toBe("auto");
  });

  it("sends one patch that pins and lifts this week's skip, or the reverse", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ error: "stop" }), { status: 400 });
      }),
    );
    const week = "2026-12-28";
    const current = { count: 2, pins: [], skips: [{ exerciseId: "bench", week }] };
    await setRotationMode(current, "bench", "push", week);
    await setRotationMode({ count: 2, pins: ["bench"], skips: [] }, "bench", "hold", week);
    await setRotationMode(current, "bench", "auto", week);
    expect(bodies).toEqual([
      { dprRotation: { count: 2, pins: ["bench"], skips: [] } },
      { dprRotation: { count: 2, pins: [], skips: [{ exerciseId: "bench", week }] } },
      { dprRotation: { count: 2, pins: [], skips: [] } },
    ]);
  });
});
