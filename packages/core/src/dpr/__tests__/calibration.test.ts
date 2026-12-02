import { describe, expect, it } from "vitest";
import {
  CALIBRATION_TUNING,
  calibrationReason,
  calibrationRepOut,
  calibrationReps,
  calibrationRequest,
  calibrationSetOrdinal,
} from "../calibration";
import type { DprDecision, DprSet } from "../decide";
import { type E1rmEstimate, type EstimateSession, estimateE1rm, learnRpeBias } from "../estimate";
import { type DprUserSettings, callForLift } from "../lift-status";
import type { DprSnapshot } from "../snapshot";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const working = (weight: number, reps: number, rpe: number | null): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});
const calibration = (weight: number, reps: number, rpe: number | null): DprSet => ({
  ...working(weight, reps, rpe),
  calibration: true,
});

function estimate(overrides: Partial<E1rmEstimate> = {}): E1rmEstimate {
  return {
    e1rm: 270,
    band: { low: 260, high: 280 },
    sd: 0.03,
    uncertain: false,
    measurements: 8,
    firstAt: day(0),
    lastRpeCheck: "normal",
    calibratedAt: null,
    ...overrides,
  };
}

function decision(est: E1rmEstimate | null, call: DprDecision["call"] = "hold") {
  return { call, estimate: est };
}

describe("calibrationReason (issue #912)", () => {
  it("asks when the estimate is uncertain: a new lift, a layoff, a range or tempo change", () => {
    expect(
      calibrationReason({ decision: decision(estimate({ uncertain: true })), now: day(10) }),
    ).toBe("uncertain");
  });

  it("asks when last session's RPE looked off for the load", () => {
    expect(
      calibrationReason({ decision: decision(estimate({ lastRpeCheck: "high" })), now: day(10) }),
    ).toBe("rpe_off");
    expect(
      calibrationReason({ decision: decision(estimate({ lastRpeCheck: "low" })), now: day(10) }),
    ).toBe("rpe_off");
  });

  it("asks a pushed lift six weeks after its last calibration (or first session)", () => {
    const sure = estimate({ calibratedAt: day(10) });
    expect(calibrationReason({ decision: decision(sure), now: day(40) })).toBeNull();
    expect(calibrationReason({ decision: decision(sure), now: day(52) })).toBe("stale");
    // A held lift isn't asked for staleness alone: holding is for piling up little fatigue.
    expect(calibrationReason({ decision: decision(sure), pushed: false, now: day(52) })).toBeNull();
    // Never calibrated: counted from the first session.
    expect(calibrationReason({ decision: decision(estimate()), now: day(43) })).toBe("stale");
  });

  it("asks a lift back from an injury before the rotation pushes it again", () => {
    expect(
      calibrationReason({ decision: decision(estimate()), returning: true, now: day(5) }),
    ).toBe("returning");
  });

  it("doesn't ask when sure, with no estimate, or on a light, deload or RPE-less call", () => {
    expect(calibrationReason({ decision: decision(estimate()), now: day(10) })).toBeNull();
    expect(calibrationReason({ decision: decision(null), now: day(10) })).toBeNull();
    const unsure = estimate({ uncertain: true });
    for (const call of ["light", "deload", "insufficient"] as const) {
      expect(calibrationReason({ decision: decision(unsure, call), now: day(10) })).toBeNull();
    }
    // An EASE after a layoff is the layoff calibration's day.
    expect(calibrationReason({ decision: decision(unsure, "reenter"), now: day(10) })).toBe(
      "uncertain",
    );
  });
});

describe("calibrationRequest", () => {
  const base = {
    repRange: { low: 3, high: 6 },
    increment: 5,
    now: day(10),
  };

  it("caps a barbell main lift at RPE 9 for 3–5 reps, aimed at the top of them", () => {
    const request = calibrationRequest({
      ...base,
      decision: decision(estimate({ uncertain: true, sd: 0.08 })),
      tier: "main",
      equipment: "Barbell",
    });
    expect(request).toMatchObject({ repsLow: 3, repsHigh: 5, rpe: 9, repOut: false });
    // 5 reps @ RPE 9 = 6 to failure: 270 / 1.2 = 225.
    expect(request?.weight).toBe(225);
    expect(request?.reason).toBe("uncertain");
  });

  it("lets accessories and machine, cable and dumbbell lifts rep out to failure", () => {
    const request = calibrationRequest({
      ...base,
      repRange: { low: 10, high: 20 },
      increment: 2.5,
      decision: decision(estimate({ e1rm: 60, uncertain: true })),
      tier: "accessory",
      equipment: "Dumbbell",
    });
    expect(request).toMatchObject({ repsLow: 8, repsHigh: 10, rpe: 10, repOut: true });
    expect((request?.weight ?? 0) % 2.5).toBe(0);
    expect(calibrationRepOut("secondary", "cable")).toBe(true);
    expect(calibrationRepOut("secondary", "machine")).toBe(true);
    expect(calibrationRepOut("secondary", "barbell")).toBe(false);
    expect(calibrationRepOut("accessory", "barbell")).toBe(true);
  });

  it("sits near the bottom of a non-main lift's range", () => {
    expect(calibrationReps("secondary", { low: 8, high: 12 })).toEqual({ low: 8, high: 10 });
    expect(calibrationReps("accessory", { low: 12, high: 20 })).toEqual({
      low: CALIBRATION_TUNING.maxLow,
      high: CALIBRATION_TUNING.maxLow + 2,
    });
    expect(calibrationReps(null, { low: 1, high: 3 })).toEqual({ low: 3, high: 5 });
  });

  it("is null when PRP is sure", () => {
    expect(
      calibrationRequest({
        ...base,
        decision: decision(estimate()),
        tier: "main",
        equipment: null,
      }),
    ).toBeNull();
  });
});

describe("calibrationSetOrdinal", () => {
  it("replaces the top set: the first with back-offs, the last of a ramp", () => {
    const call = { call: "hold" as const, weight: 200 };
    expect(calibrationSetOrdinal(call, 3, 5, 0.1)).toBe(0);
    expect(calibrationSetOrdinal(call, 3, 5, null)).toBe(2);
    expect(calibrationSetOrdinal({ call: "hold", weight: null }, 3, 5)).toBe(0);
  });
});

describe("calibration sets in the e1RM estimate", () => {
  const steady = (from: number, count: number): EstimateSession[] =>
    Array.from({ length: count }, (_, i) => ({
      date: day(from + i * 3.5),
      sets: [working(225, 5, 8), working(225, 5, 8), working(225, 5, 8)],
    }));

  it("weighs a calibration set most: one settles a new lift's estimate", () => {
    const first: EstimateSession = { date: day(0), sets: [working(200, 10, 7)] };
    const plain = estimateE1rm([first, { date: day(3), sets: [working(240, 4, 9)] }], {
      now: day(4),
    });
    const calibrated = estimateE1rm([first, { date: day(3), sets: [calibration(240, 4, 9)] }], {
      now: day(4),
    });
    expect(calibrated?.sd).toBeLessThan(plain?.sd ?? 0);
    expect(calibrated?.uncertain).toBe(false);
    expect(calibrated?.calibratedAt).toEqual(day(3));
    expect(plain?.calibratedAt).toBeNull();
    // It moves the estimate further toward what it measured (240 × 5 to failure = 280).
    expect(Math.abs((calibrated?.e1rm ?? 0) - 280)).toBeLessThan(
      Math.abs((plain?.e1rm ?? 0) - 280),
    );
  });

  it("measures the calibration set even when heavier sets were logged", () => {
    const est = estimateE1rm(
      [
        {
          date: day(0),
          sets: [calibration(200, 5, 9), working(220, 1, null)],
        },
      ],
      { now: day(1) },
    );
    // 200 × (5 + 1) to failure = 240.
    expect(est?.e1rm).toBeCloseTo(240, 0);
  });

  it("doesn't second-guess a calibration set's RPE, and says when the last RPE looked off", () => {
    const history = steady(0, 6);
    const odd: EstimateSession = { date: day(21), sets: [working(225, 5, 4)] };
    expect(estimateE1rm([...history, odd], { now: day(22) })?.lastRpeCheck).toBe("low");
    const calibrated: EstimateSession = { date: day(21), sets: [calibration(225, 5, 4)] };
    expect(estimateE1rm([...history, calibrated], { now: day(22) })?.lastRpeCheck).toBe("normal");
  });

  it("ignores a set flagged calibration without an RPE", () => {
    const est = estimateE1rm([{ date: day(0), sets: [calibration(200, 5, null)] }], {
      now: day(1),
    });
    expect(est?.calibratedAt).toBeNull();
  });
});

describe("calibration sets in the RPE bias", () => {
  it("learns from the sets after a calibration set, and weighs it more than a failure set", () => {
    // Calibrated at 225 × 5 @ RPE 9 (e1RM 270), then two sets at 225 × 5 logged RPE 8:
    // tired after the top set they had at most 1 left, so RPE 8 over-calls reserve.
    const calibrated = [calibration(225, 5, 9), working(225, 5, 8), working(225, 5, 8)];
    const bias = learnRpeBias(Array.from({ length: 6 }, () => ({ sets: calibrated })));
    expect(bias).toBeLessThan(0);
    // The same sets around a plain RPE 9 set teach nothing (no anchor).
    const plain = [working(225, 5, 9), working(225, 5, 8), working(225, 5, 8)];
    expect(learnRpeBias(Array.from({ length: 6 }, () => ({ sets: plain })))).toBe(0);
  });
});

describe("callForLift asks for calibration", () => {
  const settings: DprUserSettings = {
    units: "lb",
    aggressiveness: "moderate",
    increments: {},
    defaultRange: { low: 6, high: 8 },
  };
  function snapshot(entries: { day: number; sets: DprSet[] }[]): DprSnapshot {
    return {
      history: entries.map((entry) => ({
        exerciseId: "bench",
        repRange: { low: 3, high: 6 },
        date: day(entry.day),
        sets: entry.sets,
      })),
      routineRanges: [],
      usageRows: [],
      firstSessionAt: null,
      completedSessionCount: entries.length,
      profiles: { goal: "both", tiers: { bench: "main" } },
    };
  }
  const three = (weight: number, reps: number, rpe: number) => [
    working(weight, reps, rpe),
    working(weight, reps, rpe),
    working(weight, reps, rpe),
  ];

  it("on a new lift, with its top set target, and not once it's settled", () => {
    const input = {
      exerciseId: "bench",
      equipment: "barbell",
      settings,
    };
    const fresh = callForLift({
      ...input,
      snapshot: snapshot([{ day: 0, sets: three(185, 5, 8) }]),
      now: day(3),
    });
    expect(fresh.uncertain).toBe(true);
    expect(fresh.calibration).toMatchObject({
      repsLow: 3,
      repsHigh: 5,
      rpe: 9,
      reason: "uncertain",
    });

    const settled = callForLift({
      ...input,
      snapshot: snapshot([
        { day: 0, sets: three(185, 5, 8) },
        { day: 3, sets: [calibration(205, 4, 9), ...three(185, 5, 8)] },
        { day: 7, sets: three(185, 5, 8) },
        { day: 10, sets: three(185, 5, 8) },
      ]),
      now: day(12),
    });
    expect(settled.uncertain).toBe(false);
    expect(settled.calibration).toBeNull();
  });

  it("not in a deload week or while an injury pulls on the lift", () => {
    const input = {
      exerciseId: "bench",
      equipment: "barbell",
      settings,
      snapshot: snapshot([{ day: 0, sets: three(185, 5, 8) }]),
      now: day(3),
    };
    expect(callForLift({ ...input, injuryEffect: "light" }).calibration).toBeNull();
    expect(
      callForLift({
        ...input,
        block: { startedAt: day(-28), weeks: 4, endsAt: day(5), status: "deload" },
      }).calibration,
    ).toBeNull();
  });

  it("on a lift back from an injury (rotation reason returning)", () => {
    const sessions = [0, 3, 7, 10, 14].map((d) => ({ day: d, sets: three(185, 5, 8) }));
    const call = callForLift({
      exerciseId: "bench",
      equipment: "barbell",
      settings,
      snapshot: snapshot(sessions),
      held: true,
      returning: true,
      now: day(16),
    });
    expect(call.calibration?.reason).toBe("returning");
  });
});
