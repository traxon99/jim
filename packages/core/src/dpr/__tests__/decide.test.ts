import { describe, expect, it } from "vitest";
import {
  type DprSession,
  type DprSet,
  decideNextWeight,
  decisionLog,
  resolveRepRange,
  sessionsForKey,
} from "../decide";
import { DPR_PRESETS, type DprPresetName } from "../presets";
import { DPR_PROFILES } from "../profile";

const range = { low: 6, high: 8 };
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));

function working(weight: number, reps: number, rpe: number | null = 7): DprSet {
  return { kind: "working", weight, reps, rpe };
}
function session(n: number, sets: DprSet[]): DprSession {
  return { date: day(n), sets };
}
/** 3 working sets at one weight. */
function s3(n: number, weight: number, reps: number, rpe: number | null = 7): DprSession {
  return session(n, [
    working(weight, reps, rpe),
    working(weight, reps, rpe),
    working(weight, reps, rpe),
  ]);
}

function decide(
  sessions: DprSession[],
  preset: DprPresetName = "moderate",
  opts: {
    increment?: number;
    now?: Date;
    fallbackWeight?: number | null;
    low?: number;
    high?: number;
  } = {},
) {
  return decideNextWeight({
    sessions,
    repRange: { low: opts.low ?? range.low, high: opts.high ?? range.high },
    preset: DPR_PRESETS[preset],
    increment: opts.increment ?? 2.5,
    now: opts.now ?? day(30),
    fallbackWeight: opts.fallbackWeight,
  });
}

describe("decideNextWeight — increases", () => {
  it.each([
    // preset, sessions (newest first), expected call, weight
    ["moderate", [s3(28, 185, 8, 7.5)], "increase", 190],
    ["aggressive", [s3(28, 200, 8, 9)], "increase", 210],
    ["conservative", [s3(28, 185, 8, 7)], "hold", 185],
    ["conservative", [s3(28, 185, 8, 7), s3(25, 185, 8, 7.5)], "increase", 187.5],
    ["conservative", [s3(28, 185, 8, 7), s3(25, 180, 8, 7)], "hold", 185],
    ["moderate", [s3(28, 185, 8, 8.5)], "hold", 185],
    ["aggressive", [s3(28, 185, 8, 9.2)], "hold", 185],
    ["moderate", [s3(28, 185, 7, 7)], "hold", 185],
  ] as const)("%s: %#", (preset, sessions, call, weight) => {
    const d = decide([...sessions], preset);
    expect(d.call).toBe(call);
    expect(d.weight).toBe(weight);
  });

  it("aims for the bottom of the range after an increase", () => {
    const d = decide([s3(28, 185, 8)]);
    expect(d.targetReps).toBe(6);
    expect(d.reason).toBe("Hit 3×8 @ RPE 7");
  });

  it("aims for one more rep than last time on a hold (issue #448)", () => {
    const d = decide([s3(28, 185, 6)], "moderate", { high: 10 });
    expect(d.call).toBe("hold");
    expect(d.targetReps).toBe(7);
    expect(d.reason).toBe(
      "3×6 @ RPE 7 last time. Get 10 reps on every set at 185 (RPE 8 or less) to go UP",
    );
  });

  it("counts from the worst top set and caps at the top of the range", () => {
    const uneven = session(28, [working(185, 8), working(185, 7), working(185, 6)]);
    expect(decide([uneven], "moderate", { high: 10 }).targetReps).toBe(7);
    const d = decide([s3(28, 185, 7)]);
    expect(d.targetReps).toBe(8);
    expect(d.reason).toBe(
      "3×7 @ RPE 7 last time. Get 8 reps on every set at 185 (RPE 8 or less) to go UP",
    );
  });

  it("says how many sessions in a row go UP when the preset needs more than one (issue #712)", () => {
    const d = decide([s3(28, 185, 7)], "conservative");
    expect(d.reason).toBe(
      "3×7 @ RPE 7 last time. Get 8 reps on every set at 185 (RPE 7.5 or less), 2 sessions in a row, to go UP",
    );
  });

  it("repeats the top of the range on an over-cap RPE hold", () => {
    expect(decide([s3(28, 185, 8, 8.5)]).targetReps).toBe(8);
  });

  it("aims for the bottom of the range after a miss", () => {
    const d = decide([s3(28, 185, 4)]);
    expect(d.call).toBe("hold");
    expect(d.targetReps).toBe(6);
  });

  it("explains an over-cap RPE hold", () => {
    expect(decide([s3(28, 185, 8, 8.5)]).reason).toContain("RPE over 8 cap");
  });
});

describe("decideNextWeight — misses and deloads", () => {
  it.each([
    ["moderate", 1, "hold"],
    ["moderate", 2, "hold"],
    ["moderate", 3, "deload"],
    ["aggressive", 3, "deload"],
    ["conservative", 1, "hold"],
    ["conservative", 2, "deload"],
  ] as const)("%s after %s miss(es) → %s", (preset, misses, call) => {
    const sessions = Array.from({ length: misses }, (_, i) => s3(28 - i * 3, 200, 5));
    const d = decide(sessions, preset);
    expect(d.call).toBe(call);
    expect(d.streak).toBe(misses);
    // 200 − 10% = 180, already on a 2.5 step
    expect(d.weight).toBe(call === "deload" ? 180 : 200);
  });

  it("doesn't count a high RPE or failure as a miss when the reps are there (issue #726)", () => {
    const sessions = [s3(28, 200, 7, 10), s3(25, 200, 7, 9.5), s3(22, 200, 7, 10)];
    const d = decide(sessions);
    expect(d).toMatchObject({ call: "hold", weight: 200, streak: 0, targetReps: 8 });
    expect(d.reason).not.toContain("Missed");
    expect(d.reason).toContain("3×7 @ RPE 10 to failure last time");
  });

  it("never counts a set taken to failure as a miss, even under the range (issue #726)", () => {
    const failed = (n: number) =>
      session(n, [working(200, 6, 9), { kind: "failure", weight: 200, reps: 4, rpe: null }]);
    const d = decide([failed(28), failed(25), failed(22)]);
    expect(d).toMatchObject({ call: "hold", weight: 200, streak: 0 });
    // The same reps without failure are a real miss streak.
    const short = [s3(28, 200, 4, 9), s3(25, 200, 4, 9), s3(22, 200, 4, 9)];
    expect(decide(short).call).toBe("deload");
  });

  it("rounds the deload down to the increment", () => {
    const sessions = [s3(28, 185, 4), s3(25, 185, 4), s3(22, 185, 4)];
    // 185 × 0.9 = 166.5 → 165
    expect(decide(sessions).weight).toBe(165);
  });

  it("keeps a drop right after a miss rather than holding at the usual weight", () => {
    const sessions = [s3(28, 195, 6), s3(25, 200, 5), s3(22, 200, 6)];
    expect(decide(sessions)).toMatchObject({ call: "hold", weight: 195 });
  });

  it("resets the miss streak once the weight changes", () => {
    const sessions = [s3(28, 195, 5), s3(25, 200, 5), s3(22, 200, 5)];
    const d = decide(sessions);
    expect(d.call).toBe("hold");
    expect(d.streak).toBe(1);
  });

  it("rounds kg deloads to the kg step", () => {
    const sessions = [s3(28, 83, 4), s3(25, 83, 4), s3(22, 83, 4)];
    // 83 × 0.9 = 74.7 → 73.75 on a 1.25 kg step
    expect(decide(sessions, "moderate", { increment: 1.25 }).weight).toBe(73.75);
  });
});

describe("decideNextWeight — layoffs", () => {
  it.each([
    [13, "increase", 190],
    [14, "reenter", 175], // 185 × 0.95 = 175.75 → 175
    [27, "reenter", 175],
    [28, "reenter", 165], // 185 × 0.9 = 166.5 → 165
    [60, "reenter", 165],
  ] as const)("%s days off → %s %s", (gap, call, weight) => {
    const d = decide([s3(0, 185, 8)], "moderate", { now: day(gap) });
    expect(d.call).toBe(call);
    expect(d.weight).toBe(weight);
  });

  it("takes priority over a pending deload", () => {
    const sessions = [s3(6, 200, 5), s3(3, 200, 5), s3(0, 200, 5)];
    expect(decide(sessions, "moderate", { now: day(40) }).call).toBe("reenter");
  });
});

describe("decideNextWeight — RPE and set kinds", () => {
  it("is insufficient with no history, falling back to the target weight", () => {
    const d = decide([], "moderate", { fallbackWeight: 135 });
    expect(d).toMatchObject({ call: "insufficient", weight: 135 });
    expect(decide([]).weight).toBeNull();
  });

  it("is insufficient when no session has RPE, using the last weight", () => {
    const d = decide([s3(28, 185, 8, null)], "moderate", { fallbackWeight: 135 });
    expect(d).toMatchObject({ call: "insufficient", weight: 185, reason: "Add RPE for PRP" });
  });

  it("skips a session missing RPE and decides from the last eligible one", () => {
    const d = decide([s3(28, 185, 8, null), s3(25, 185, 8, 7)]);
    expect(d.call).toBe("increase");
    expect(d.reason).toContain("Add RPE for PRP");
  });

  it("treats one missing RPE as making the whole session ineligible", () => {
    const partial = session(28, [working(185, 8, 7), working(185, 8, null)]);
    expect(decide([partial]).call).toBe("insufficient");
  });

  it("ignores warm-up and drop sets", () => {
    const mixed = session(28, [
      { kind: "warmup", weight: 95, reps: 3, rpe: null },
      working(185, 8, 7),
      working(185, 8, 7.5),
      { kind: "drop", weight: 135, reps: 4, rpe: 10 },
    ]);
    expect(decide([mixed])).toMatchObject({ call: "increase", weight: 190 });
  });

  it("tracks failure sets like working sets, without needing an RPE (issue #726)", () => {
    // Failing at 11 on a 6–8 range puts 8 reps at RPE 7: under the cap.
    const past = session(28, [
      working(185, 8, 7),
      working(185, 8, 7.5),
      { kind: "failure", weight: 185, reps: 11, rpe: null },
    ]);
    expect(decide([past])).toMatchObject({ call: "increase", weight: 190 });
    // Failing right at the top of the range is RPE 10 there: hold.
    const atTop = session(28, [
      working(185, 8, 7),
      { kind: "failure", weight: 185, reps: 8, rpe: null },
    ]);
    expect(decide([atTop])).toMatchObject({ call: "hold", streak: 0 });
    // A session of only failure sets still counts as history.
    const only = session(28, [{ kind: "failure", weight: 185, reps: 7, rpe: null }]);
    expect(decide([only])).toMatchObject({ call: "hold", weight: 185, targetReps: 8 });
  });

  it("learns from an overridden weight", () => {
    // DPR suggested 190 but the user did 195 and hit it, near the RPE cap.
    const d = decide([s3(28, 195, 8, 7.5), s3(25, 185, 8)]);
    expect(d.weight).toBe(200);
  });
});

describe("decideNextWeight — ramped sets (issue #385)", () => {
  /** Two lead-in sets building to `top`. */
  function ramped(n: number, top: number, reps: number, rpe: number | null = 7.5): DprSession {
    return session(n, [
      working(top - 20, reps, rpe === null ? null : rpe - 1.5),
      working(top - 10, reps, rpe === null ? null : rpe - 1),
      working(top, reps, rpe),
    ]);
  }

  it("judges a ramped session by its top set", () => {
    const d = decide([ramped(28, 190, 8, 7.5)]);
    expect(d).toMatchObject({ call: "increase", weight: 195, previousWeight: 190 });
    expect(d.reason).toBe("Hit 1×8 @ 190, RPE 7.5");
  });

  it("doesn't let easy lead-in sets carry a hard top set", () => {
    expect(decide([ramped(28, 190, 8, 8.5)]).call).toBe("hold");
  });

  it("only needs RPE on the top sets", () => {
    const s = session(28, [working(170, 8, null), working(180, 8, null), working(190, 8, 7)]);
    expect(decide([s]).call).toBe("increase");
  });

  it("counts a missed top set, not lighter lead-ins hitting their reps", () => {
    const sessions = [ramped(28, 200, 5, 8), ramped(25, 200, 5, 8), ramped(22, 200, 5, 8)];
    expect(decide(sessions).call).toBe("deload");
  });
});

describe("decideNextWeight — RPE sanity check (issue #385)", () => {
  // 185 × 8 @ RPE 8.5 is a steady ~243 e1RM, just over moderate's cap.
  const history = [s3(19, 185, 8, 8.5), s3(16, 185, 8, 8.5), s3(13, 185, 8, 8.5)];

  it("judges a too-low RPE at what the e1RM estimate expects (issue #909)", () => {
    // The estimate drifts up ~0.75%/week, so 9 days on 185 × 8 is RPE 8, not 8.5…
    const d = decide([s3(28, 185, 8, 4), ...history]);
    expect(d.reason).toContain("RPE 4 looks low for this load, judged as 8");
    // …which earns a normal step, not an outperformance jump off RPE 4.
    expect(d).toMatchObject({ call: "increase", weight: 190 });
    expect(decide([s3(28, 185, 8, 4), ...history], "conservative").call).toBe("hold");
  });

  it("still takes a plausible easier session at its word", () => {
    expect(decide([s3(28, 185, 8, 7), ...history]).call).toBe("increase");
  });

  it("doesn't count a too-high RPE as a miss or toward a deload", () => {
    const d = decide([s3(28, 185, 5, 9.5), s3(25, 185, 5, 9.5), ...history], "conservative");
    expect(d.call).toBe("hold");
    expect(d.reason).toContain("RPE looks high vs your history");
    expect(d.streak).toBe(0);
  });

  it("accepts a new normal once it repeats", () => {
    const bad = [s3(31, 185, 5, 9.5), s3(28, 185, 5, 9.5), s3(25, 185, 5, 9.5)];
    // Two off sessions in a row move the baseline, so the third is a real miss…
    expect(decide([...bad, ...history], "conservative", { now: day(32) })).toMatchObject({
      call: "hold",
      streak: 1,
    });
    // …and the fourth makes it two in a row.
    expect(
      decide([s3(34, 185, 5, 9.5), ...bad, ...history], "conservative", { now: day(35) }).call,
    ).toBe("deload");
  });

  it("needs two earlier sessions before second-guessing an RPE", () => {
    expect(decide([s3(28, 185, 8, 4), s3(25, 185, 8, 8)]).call).toBe("increase");
  });
});

describe("decideNextWeight — outperforming PRP (issue #385)", () => {
  it("programs from the session when the user beats PRP's weight at a low RPE", () => {
    // DPR suggested 190 off 185 × 8; the user did 205 × 8 @ RPE 6.
    const d = decide([s3(28, 205, 8, 6), s3(25, 185, 8, 7.5)]);
    expect(d.call).toBe("increase");
    // The estimate moves toward 205 × 8 @ 6 (e1RM 287) but trusts a set far
    // from failure less than 185 × 8 @ 7.5 (issue #909): a normal jump.
    expect(d.weight).toBe(210);
    expect(d.previousWeight).toBe(205);
    expect(d.reason).toBe("Beat PRP's 190 with 3×8 @ RPE 6 — stronger than your history shows");
  });

  it("counts reps past the top of the range at PRP's weight", () => {
    const d = decide([s3(28, 190, 12, 6), s3(25, 185, 8, 7.5)]);
    expect(d.reason).toContain("Beat PRP's 190");
    expect(d.weight).toBeGreaterThan(195);
  });

  it("skips the conservative preset's second qualifying session", () => {
    const d = decide([s3(28, 195, 8, 6), s3(25, 185, 8, 7)], "conservative");
    expect(d.call).toBe("increase");
    expect(d.weight).toBeGreaterThan(197.5);
  });

  it("stays a normal call when the RPE isn't low", () => {
    const d = decide([s3(28, 205, 8, 7.5), s3(25, 185, 8, 7.5)]);
    expect(d).toMatchObject({ call: "increase", weight: 210 });
  });

  it("needs history to beat", () => {
    expect(decide([s3(28, 205, 8, 5)]).weight).toBe(210);
  });
});

describe("resolveRepRange", () => {
  const history = [
    { exerciseId: "bench", targetRepsLow: 8, targetRepsHigh: 12, updatedAt: day(1) },
    { exerciseId: "bench", targetRepsLow: 4, targetRepsHigh: 6, updatedAt: day(5) },
    { exerciseId: "squat", targetRepsLow: 3, targetRepsHigh: 5, updatedAt: day(9) },
  ];

  it("prefers the running routine's range", () => {
    expect(resolveRepRange("bench", { targetRepsLow: 10, targetRepsHigh: 15 }, history)).toEqual({
      low: 10,
      high: 15,
    });
  });

  it("falls back to the most recent routine with the lift", () => {
    expect(
      resolveRepRange("bench", { targetRepsLow: null, targetRepsHigh: null }, history),
    ).toEqual({ low: 4, high: 6 });
  });

  it("falls back to the 6–10 default", () => {
    expect(resolveRepRange("row", null, history)).toEqual({ low: 6, high: 10 });
  });

  it("treats a single bound as a fixed rep target", () => {
    expect(resolveRepRange("bench", { targetRepsLow: 5, targetRepsHigh: null })).toEqual({
      low: 5,
      high: 5,
    });
  });
});

describe("per-range isolation", () => {
  it("keeps heavy and volume bench apart", () => {
    const heavy = { low: 4, high: 6 };
    const volume = { low: 8, high: 12 };
    const history = [
      { exerciseId: "bench", repRange: heavy, ...s3(28, 225, 6, 7) },
      { exerciseId: "bench", repRange: volume, ...s3(26, 165, 9, 8) },
      { exerciseId: "squat", repRange: heavy, ...s3(27, 315, 6, 7) },
    ];
    const heavySessions = sessionsForKey(history, "bench", heavy);
    expect(heavySessions).toHaveLength(1);
    expect(
      decideNextWeight({
        sessions: heavySessions,
        repRange: heavy,
        preset: DPR_PRESETS.moderate,
        increment: 2.5,
        now: day(30),
      }),
    ).toMatchObject({ call: "increase", weight: 230 });
    expect(
      decideNextWeight({
        sessions: sessionsForKey(history, "bench", volume),
        repRange: volume,
        preset: DPR_PRESETS.moderate,
        increment: 2.5,
        now: day(30),
      }),
    ).toMatchObject({ call: "hold", weight: 165 });
  });
});

describe("decisionLog", () => {
  it("replays the call made after each session, newest first", () => {
    const sessions = [s3(0, 185, 8), s3(3, 190, 6), s3(30, 190, 8)];
    const log = decisionLog(sessions, {
      repRange: range,
      preset: DPR_PRESETS.moderate,
      increment: 2.5,
      now: day(32),
    });
    expect(log.map((e) => e.decision.call)).toEqual(["increase", "reenter", "increase"]);
    expect(log.map((e) => e.sessionDate)).toEqual([day(30), day(3), day(0)]);
  });
});

describe("decideNextWeight — rest compliance (issue #233)", () => {
  /**
   * 3 working sets, the 2nd and 3rd at `reps` after `rest` of a 120s target
   * (the 1st, with no rest before it, hits the top of the range).
   */
  function rested(n: number, weight: number, reps: number, rpe: number, rest: number) {
    return session(n, [
      working(weight, 8, rpe),
      { ...working(weight, reps, rpe), restSeconds: rest, restTargetSeconds: 120 },
      { ...working(weight, reps, rpe), restSeconds: rest, restTargetSeconds: 120 },
    ]);
  }

  it("lets a session on short rests qualify a little over the RPE cap", () => {
    // Moderate caps at RPE 8; 8.5 on short rest still earns the increase.
    const d = decide([rested(28, 185, 8, 8.5, 60)]);
    expect(d.call).toBe("increase");
    expect(d.reason).toBe("Hit 3×8 @ RPE 8.5 on short rest");
    expect(d.weight).toBe(190);
  });

  it("gives no credit when the full rest was taken", () => {
    expect(decide([rested(28, 185, 8, 8.5, 120)]).call).toBe("hold");
  });

  it("doesn't count a rep miss after a short rest toward a deload", () => {
    const sessions = [
      rested(28, 200, 5, 8, 45),
      rested(25, 200, 5, 8, 45),
      rested(22, 200, 5, 8, 45),
    ];
    const d = decide(sessions);
    expect(d.call).toBe("hold");
    expect(d.streak).toBe(0);
  });

  it("still counts a rep miss after a full rest", () => {
    const sessions = [
      rested(28, 200, 5, 8, 150),
      rested(25, 200, 5, 8, 150),
      rested(22, 200, 5, 8, 150),
    ];
    expect(decide(sessions).call).toBe("deload");
  });
});

describe("decideNextWeight — light days (issue #235)", () => {
  function light(s: DprSession): DprSession {
    return { ...s, intensity: "light" };
  }

  it("ignores a light session when deciding", () => {
    // Qualified at 185, then went light at 165: still an increase from 185.
    const d = decide([light(s3(29, 165, 8, 6)), s3(28, 185, 8, 7.5)]);
    expect(d.call).toBe("increase");
    expect(d.previousWeight).toBe(185);
    expect(d.weight).toBe(190);
  });

  it("doesn't break a conservative qualifying streak", () => {
    const d = decide(
      [s3(29, 185, 8, 7), light(s3(28, 165, 6, 9)), s3(25, 185, 8, 7)],
      "conservative",
    );
    expect(d.call).toBe("increase");
    expect(d.streak).toBe(2);
  });

  it("doesn't add to a miss streak", () => {
    const sessions = [light(s3(29, 180, 4)), s3(28, 200, 5), s3(25, 200, 5)];
    const d = decide(sessions);
    expect(d.call).toBe("hold");
    expect(d.streak).toBe(2);
  });

  it("still counts as training for layoff purposes", () => {
    // 20 days since the last full session, but a light one 2 days ago.
    const d = decide([light(s3(28, 165, 8)), s3(10, 185, 8)], "moderate", { now: day(30) });
    expect(d.call).toBe("increase");
  });

  it("falls back to light sessions when that's all there is", () => {
    const d = decide([light(s3(28, 165, 8, 7))]);
    expect(d.call).toBe("increase");
    expect(d.previousWeight).toBe(165);
  });
});

describe("decideNextWeight — last session (PRP popover)", () => {
  it("reports the newest session's top sets", () => {
    const d = decide([s3(28, 185, 8, 7.5), s3(25, 180, 8, 7)]);
    expect(d.last).toEqual({ date: day(28), weight: 185, sets: 3, reps: 8, rpe: 7.5 });
  });

  it("uses the fewest reps among the top sets", () => {
    const d = decide([session(28, [working(185, 8), working(185, 6)])]);
    expect(d.last).toMatchObject({ sets: 2, reps: 6 });
  });

  it("is null with no history", () => {
    expect(decide([], "moderate", { fallbackWeight: 100 }).last).toBeNull();
  });
});

describe("decideNextWeight — STAY at the usual weight (issue #938)", () => {
  it("doesn't take a calibration set as the working weight", () => {
    const calibrated = session(28, [
      { kind: "working", weight: 205, reps: 5, rpe: 9, calibration: true },
      working(185, 8),
      working(185, 8),
    ]);
    const d = decide([calibrated, s3(25, 185, 8), s3(22, 185, 8)]);
    expect(d.previousWeight).toBe(185);
    expect(d.call).not.toBe("hold");
  });

  it("takes a calibration set at PRP's weight as the top set, not a lighter session", () => {
    // A ramp of 140 → 150 → 160 with the 160 set as PRP's calibration set,
    // at the weight PRP asked for: a session at 160 that hit the top of the
    // range, not a lighter one at 150.
    const ramp = (n: number, reps: number, rpe: number, calibration = false): DprSession =>
      session(n, [
        working(140, reps, 6.5),
        working(150, reps, 7),
        { kind: "working", weight: 160, reps, rpe, calibration },
      ]);
    const sessions = [ramp(28, 12, 9.5, true), ramp(21, 11, 8.5), ramp(14, 10, 9)];
    const d = decideNextWeight({
      sessions,
      repRange: { low: 8, high: 12 },
      preset: DPR_PRESETS.aggressive,
      profile: DPR_PROFILES.secondary,
      increment: 5,
      now: day(30),
    });
    expect(d).toMatchObject({ call: "increase", previousWeight: 160 });
    expect(d.weight).toBeGreaterThan(160);
    expect(d.reason).not.toMatch(/lighter/i);
    expect(d.last).toMatchObject({ weight: 160, reps: 12 });
  });

  it("still leaves out a calibration set heavier than PRP asked", () => {
    const probed = session(28, [
      working(185, 8),
      working(185, 8),
      { kind: "working", weight: 205, reps: 5, rpe: 9, calibration: true },
    ]);
    const d = decide([probed, s3(25, 185, 7), s3(22, 185, 7)]);
    expect(d.previousWeight).toBe(185);
    expect(d.last).toMatchObject({ weight: 185 });
  });

  it("doesn't let one lighter session become the STAY weight", () => {
    // RDL at 185, then a lighter 135 week PRP didn't ask for.
    const sessions = [s3(28, 135, 8, 6), s3(25, 185, 7), s3(22, 185, 7), s3(19, 185, 6)];
    const d = decide(sessions);
    expect(d).toMatchObject({ call: "hold", weight: 185, previousWeight: 185, streak: 0 });
    // The reps aimed for are the last ones done at 185.
    expect(d.targetReps).toBe(7);
  });

  it("holds at the rounded median of recent weights", () => {
    // Median of 135, 180, 185, 190, 185 is 185.
    const sessions = [
      s3(28, 135, 8, 6),
      s3(25, 180, 7),
      s3(22, 185, 7),
      s3(19, 190, 6, 9),
      s3(16, 185, 7),
    ];
    expect(decide(sessions).weight).toBe(185);
    // An even window takes the middle two's mean, rounded to the increment: 135, 180, 185, 190 → 182.5.
    expect(decide(sessions.slice(0, 4)).weight).toBe(182.5);
  });

  it("keeps a drop after misses, and PRP's own DOWN", () => {
    const sessions = [s3(28, 135, 8, 6), s3(25, 200, 4, 9), s3(22, 200, 4, 9), s3(19, 200, 4, 9)];
    // The session before 135 was a miss, so the drop is kept.
    expect(decide(sessions).weight).toBe(135);
    // A deload PRP called, then followed, stands.
    const followed = [s3(28, 180, 7), s3(25, 200, 4, 9), s3(22, 200, 4, 9), s3(19, 200, 4, 9)];
    expect(decide(followed).weight).toBe(180);
  });

  it("caps the STAY weight at PRP's own call before the lighter session", () => {
    // Misses at 200 → PRP's DOWN to 180, followed once, then a lighter 135.
    // The median is 200, but PRP was asking for 180.
    const sessions = [
      s3(28, 135, 8, 6),
      s3(25, 180, 7),
      s3(22, 200, 4, 9),
      s3(19, 200, 4, 9),
      s3(16, 200, 4, 9),
    ];
    expect(decide(sessions)).toMatchObject({ call: "hold", weight: 180 });
  });

  it("keeps a heavier session as the weight to beat", () => {
    const sessions = [s3(28, 195, 7, 8.5), s3(25, 185, 7), s3(22, 185, 7)];
    expect(decide(sessions)).toMatchObject({ call: "hold", weight: 195 });
  });

  it("ignores sessions before a layoff", () => {
    const afterLayoff = [s3(28, 135, 8, 6), s3(10, 185, 7), s3(7, 185, 7)];
    expect(decide(afterLayoff).weight).not.toBe(185);
  });

  it("keeps a climbing lift at its latest weight before the drop", () => {
    // Median of 135, 185, 180, 175, 170 is 175, but the lift was at 185.
    const sessions = [
      s3(28, 135, 8, 6),
      s3(25, 185, 7),
      s3(22, 180, 7),
      s3(19, 175, 7),
      s3(16, 170, 7),
    ];
    expect(decide(sessions)).toMatchObject({ call: "hold", weight: 185 });
  });

  it("keeps the lighter weight after a miss at it", () => {
    const sessions = [s3(28, 180, 5, 9), s3(25, 185, 6, 9), s3(22, 185, 6, 9), s3(19, 185, 6, 9)];
    expect(decide(sessions).weight).toBe(180);
    // A wildly off session (135 × 4 after 185 × 7) reads as a one-off, not a miss.
    const offDay = [s3(28, 135, 4, 9.5), s3(25, 185, 7), s3(22, 185, 7), s3(19, 185, 7)];
    expect(decide(offDay).weight).toBe(185);
  });

  it("leaves light days out of the window", () => {
    const light = { ...s3(28, 135, 8, 6), intensity: "light" as const };
    expect(decide([light, s3(25, 185, 7), s3(22, 185, 7)]).weight).toBe(185);
  });
});
