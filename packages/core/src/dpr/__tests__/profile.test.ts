import { describe, expect, it } from "vitest";
import { backtestHistory, summarizeBacktest } from "../backtest";
import {
  type DprHistoryEntry,
  type DprSession,
  type DprSet,
  type RepRange,
  decideNextWeight,
  decisionLog,
} from "../decide";
import { callForLift } from "../lift-status";
import { DPR_PRESETS, type DprPresetName } from "../presets";
import {
  DPR_PROFILES,
  type DprProfile,
  buildProfileContext,
  dprProfile,
  goalProgramOf,
  loadTargetReps,
  profileForLift,
  profilePreset,
} from "../profile";
import { backoffWeights, workingSetWeights } from "../ramp";
import { type DprSnapshot, applyDprProfiles } from "../snapshot";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const working = (weight: number, reps: number, rpe: number | null = 7): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});
const session = (n: number, sets: DprSet[]): DprSession => ({ date: day(n), sets });
const s3 = (n: number, weight: number, reps: number, rpe = 7) =>
  session(n, [working(weight, reps, rpe), working(weight, reps, rpe), working(weight, reps, rpe)]);

function decide(
  profile: DprProfile,
  sessions: DprSession[],
  opts: { preset?: DprPresetName; increment?: number; range?: RepRange } = {},
) {
  return decideNextWeight({
    sessions,
    repRange: opts.range ?? profile.repRange,
    preset: DPR_PRESETS[opts.preset ?? "moderate"],
    increment: opts.increment ?? 5,
    now: day(30),
    profile,
  });
}

describe("dprProfile", () => {
  it.each([
    ["main", "strength", "strength"],
    ["main", "both", "strength"],
    ["main", "size", "size"],
    ["secondary", "strength", "secondary"],
    ["secondary", "both", "secondary"],
    ["secondary", "size", "secondary"],
    ["accessory", "strength", "accessory"],
    ["accessory", "both", "accessory"],
    ["accessory", "size", "accessory"],
  ] as const)("%s × %s runs %s", (tier, goal, name) => {
    expect(dprProfile(tier, goal).name).toBe(name);
  });

  it("supplies each profile's default range, cap and mode", () => {
    expect(DPR_PROFILES.strength).toMatchObject({
      mode: "load",
      repRange: { low: 3, high: 6 },
      rpeCap: 8,
    });
    expect(DPR_PROFILES.size).toMatchObject({ mode: "double", repRange: { low: 6, high: 10 } });
    expect(DPR_PROFILES.secondary).toMatchObject({
      mode: "double",
      repRange: { low: 8, high: 12 },
    });
    expect(DPR_PROFILES.accessory).toMatchObject({
      mode: "reps",
      repRange: { low: 10, high: 20 },
      rpeCap: 9,
    });
  });

  it("aims a strength top set at the middle of its range", () => {
    expect(loadTargetReps({ low: 3, high: 6 })).toBe(5);
    expect(loadTargetReps({ low: 5, high: 5 })).toBe(5);
  });
});

describe("profilePreset", () => {
  it("scales the profile's cap with the preset", () => {
    expect(profilePreset(DPR_PROFILES.accessory, DPR_PRESETS.conservative).rpeCap).toBe(8.5);
    expect(profilePreset(DPR_PROFILES.accessory, DPR_PRESETS.moderate).rpeCap).toBe(9);
    expect(profilePreset(DPR_PROFILES.accessory, DPR_PRESETS.aggressive).rpeCap).toBe(9.5);
    expect(profilePreset(DPR_PROFILES.strength, DPR_PRESETS.aggressive).rpeCap).toBe(9);
  });

  it("keeps the preset's % jump only for double progression", () => {
    expect(profilePreset(DPR_PROFILES.size, DPR_PRESETS.aggressive).jumpPct).toBe(0.05);
    expect(profilePreset(DPR_PROFILES.strength, DPR_PRESETS.aggressive).jumpPct).toBeNull();
    expect(profilePreset(DPR_PROFILES.accessory, DPR_PRESETS.aggressive).jumpPct).toBeNull();
  });

  it("keeps the preset's streak and miss rules", () => {
    const preset = profilePreset(DPR_PROFILES.strength, DPR_PRESETS.conservative);
    expect(preset).toMatchObject({ qualifyingSessions: 2, deloadAfterMisses: 2 });
  });
});

describe("main × strength: top set + back-offs", () => {
  const strength = DPR_PROFILES.strength;
  const topAndBackoffs = (n: number, top: number, reps: number, rpe: number, backoffReps = 5) =>
    session(n, [
      working(top, reps, rpe),
      working(top * 0.9, backoffReps, 9.5),
      working(top * 0.9, backoffReps, 9.5),
    ]);

  it("goes up one step when the top set hits its target at or under the cap", () => {
    const d = decide(strength, [topAndBackoffs(28, 225, 5, 8)], { preset: "aggressive" });
    expect(d.call).toBe("increase");
    expect(d.weight).toBe(230);
    expect(d.targetReps).toBe(5);
  });

  it("judges the top set alone: back-off reps and RPE don't count", () => {
    // Back-offs short of the range at RPE 9.5 neither block UP nor count as a miss.
    const d = decide(strength, [topAndBackoffs(28, 225, 5, 7.5, 2)]);
    expect(d.call).toBe("increase");
    expect(d.reason).toBe("Hit 1×5 @ 225, RPE 7.5");
    expect(d.last).toMatchObject({ sets: 1, reps: 5, weight: 225 });
  });

  it("only the first set at the top weight is the top set", () => {
    const d = decide(strength, [session(28, [working(225, 5, 8), working(225, 2, 10)])]);
    expect(d.call).toBe("increase");
  });

  it("holds at the target when the top set falls short of it", () => {
    const d = decide(strength, [topAndBackoffs(28, 225, 4, 8)]);
    expect(d.call).toBe("hold");
    expect(d.targetReps).toBe(5);
    expect(d.reason).toBe(
      "1×4 @ 225, RPE 8 last time. Get 5 reps on the top set at 225 (RPE 8 or less) to go UP",
    );
  });

  it("counts a top set under the range as a miss", () => {
    const d = decide(strength, [
      topAndBackoffs(28, 225, 2, 9.5),
      topAndBackoffs(25, 225, 2, 9.5),
      topAndBackoffs(22, 225, 2, 9.5),
    ]);
    expect(d.call).toBe("deload");
  });

  it("uses the routine's own range when it sets one", () => {
    const d = decide(strength, [topAndBackoffs(28, 225, 7, 8)], { range: { low: 6, high: 8 } });
    expect(d.call).toBe("increase");
    expect(d.targetReps).toBe(7);
  });

  it("prefills back-offs at a % of the top set", () => {
    expect(backoffWeights(225, 3, 5, 0.1)).toEqual([225, 205, 205]);
    expect(workingSetWeights({ call: "increase", weight: 225 }, 3, 5, 0.1)).toEqual([
      225, 205, 205,
    ]);
    expect(workingSetWeights({ call: "increase", weight: 225 }, 3, 5)).toEqual([205, 215, 225]);
    expect(workingSetWeights({ call: "light", weight: 200 }, 2, 5, 0.1)).toEqual([200, 200]);
  });
});

describe("main × size and secondary: double progression", () => {
  it("main × size goes up by the preset's jump once every set tops 6–10", () => {
    const d = decide(DPR_PROFILES.size, [s3(28, 200, 10, 8)], {
      preset: "aggressive",
      increment: 2.5,
    });
    expect(d.call).toBe("increase");
    expect(d.weight).toBe(210);
  });

  it("secondary lifts qualify up to RPE 8.5 on 8–12", () => {
    expect(decide(DPR_PROFILES.secondary, [s3(28, 100, 12, 8.5)]).call).toBe("increase");
    expect(decide(DPR_PROFILES.secondary, [s3(28, 100, 12, 9)]).call).toBe("hold");
    const climbing = decide(DPR_PROFILES.secondary, [s3(28, 100, 10, 8)]);
    expect(climbing.call).toBe("hold");
    expect(climbing.targetReps).toBe(11);
  });
});

describe("accessory: reps-first over a wide range", () => {
  const accessory = DPR_PROFILES.accessory;

  it("a 20 lb lateral raise never jumps before the top of the range", () => {
    for (const reps of [10, 12, 15, 19]) {
      const d = decide(accessory, [s3(28, 20, reps, 6)], { preset: "aggressive" });
      expect(d.call).toBe("hold");
      expect(d.weight).toBe(20);
      expect(d.targetReps).toBe(Math.min(20, reps + 1));
    }
  });

  it("goes up exactly one step at the top, reps back to the bottom", () => {
    const d = decide(accessory, [s3(28, 20, 20, 9)], { preset: "aggressive" });
    expect(d.call).toBe("increase");
    expect(d.weight).toBe(25);
    expect(d.targetReps).toBe(10);
  });

  it("never takes an outperformance jump, even well past the range at a low RPE", () => {
    const d = decide(accessory, [s3(28, 20, 25, 5), s3(25, 20, 15, 7)], { preset: "aggressive" });
    expect(d.call).toBe("increase");
    expect(d.weight).toBe(25);
  });

  it("the v1 rules would jump the same raise early on a 6–10 range", () => {
    const v1 = decideNextWeight({
      sessions: [s3(28, 20, 10, 6)],
      repRange: { low: 6, high: 10 },
      preset: DPR_PRESETS.aggressive,
      increment: 5,
      now: day(30),
    });
    expect(v1.call).toBe("increase");
  });
});

describe("rep PRs at the current load", () => {
  it("count as progress in the reason", () => {
    const d = decide(DPR_PROFILES.accessory, [s3(28, 20, 14, 7), s3(25, 20, 12, 7)]);
    expect(d.call).toBe("hold");
    expect(d.reason).toMatch(/^3×14 @ RPE 7 \(\+2 reps\) last time/);
  });

  it("only beat earlier sessions at the same weight", () => {
    const first = decide(DPR_PROFILES.accessory, [s3(28, 25, 11, 7), s3(25, 20, 18, 7)]);
    expect(first.reason).not.toMatch(/\+\d rep/);
    const flat = decide(DPR_PROFILES.accessory, [s3(28, 20, 12, 7), s3(25, 20, 12, 7)]);
    expect(flat.reason).not.toMatch(/\+\d rep/);
  });

  it("say +1 rep on a strength top set", () => {
    const strength = DPR_PROFILES.strength;
    const d = decide(strength, [
      session(28, [working(225, 4, 8.5)]),
      session(25, [working(225, 3, 8.5)]),
    ]);
    expect(d.reason).toMatch(/^1×4 @ RPE 8\.5 \(\+1 rep\) last time/);
  });
});

describe("profiles in the snapshot", () => {
  const entry = (
    exerciseId: string,
    n: number,
    repRange: RepRange,
    rangeFromDefault: boolean,
    sets: DprSet[],
  ): DprHistoryEntry => ({ exerciseId, date: day(n), repRange, rangeFromDefault, sets });

  const snapshot: DprSnapshot = {
    history: [
      entry("raise", 20, { low: 6, high: 10 }, true, [working(20, 15, 7)]),
      entry("raise", 25, { low: 6, high: 10 }, true, [working(20, 16, 7)]),
      entry("squat", 25, { low: 5, high: 5 }, false, [working(225, 5, 8)]),
      entry("mystery", 25, { low: 6, high: 10 }, true, [working(50, 8, 7)]),
    ],
    routineRanges: [],
    usageRows: [],
    firstSessionAt: day(20),
    completedSessionCount: 2,
  };
  const profiles = buildProfileContext({
    exercises: [
      {
        id: "raise",
        name: "Dumbbell Lateral Raise",
        equipment: "dumbbell",
        mechanic: "isolation",
      },
      { id: "squat", name: "Barbell Squat", equipment: "barbell", mechanic: "compound" },
    ],
    goal: "both",
  });
  const profiled = applyDprProfiles(snapshot, profiles);

  it("re-keys default-range sessions to the lift's profile range, never a routine's", () => {
    expect(profiled.history.map((h) => [h.exerciseId, h.repRange])).toEqual([
      ["raise", { low: 10, high: 20 }],
      ["raise", { low: 10, high: 20 }],
      ["squat", { low: 5, high: 5 }],
      ["mystery", { low: 6, high: 10 }],
    ]);
    expect(applyDprProfiles(snapshot, null)).toBe(snapshot);
  });

  it("makes the call on the lift's profile and says which", () => {
    const settings = {
      units: "lb" as const,
      aggressiveness: "moderate" as const,
      increments: {},
      defaultRange: { low: 6, high: 10 },
    };
    const raise = callForLift({
      snapshot: profiled,
      exerciseId: "raise",
      equipment: "dumbbell",
      settings,
      now: day(27),
    });
    expect(raise.profile?.name).toBe("accessory");
    expect(raise.repRange).toEqual({ low: 10, high: 20 });
    expect(raise.rpeCap).toBe(9);
    expect(raise.decision).toMatchObject({ call: "hold", weight: 20, targetReps: 17 });

    const unknown = callForLift({
      snapshot: profiled,
      exerciseId: "mystery",
      equipment: null,
      settings,
      now: day(27),
    });
    expect(unknown.profile).toBeNull();
    expect(unknown.rpeCap).toBe(8);
  });

  it("follows the tier override", () => {
    const overridden = buildProfileContext({
      exercises: [{ id: "squat", name: "Barbell Squat", equipment: "barbell" }],
      overrides: { squat: "secondary" },
      goal: "strength",
    });
    expect(profileForLift(overridden, "squat")?.name).toBe("secondary");
    expect(profileForLift(overridden, "other")).toBeNull();
    expect(profileForLift(null, "squat")).toBeNull();
  });

  it("takes the goal from the block's program, else the active one", () => {
    const programs = [
      { id: "a", isActive: true, deletedAt: null },
      { id: "b", isActive: false, deletedAt: null },
      { id: "c", isActive: false, deletedAt: day(1) },
    ];
    expect(goalProgramOf(programs, "b")?.id).toBe("b");
    expect(goalProgramOf(programs, "c")?.id).toBe("a");
    expect(goalProgramOf(programs)?.id).toBe("a");
    expect(goalProgramOf([])).toBeNull();
  });

  it("replays the decision log on the profile", () => {
    const log = decisionLog([s3(25, 20, 20, 8), s3(22, 20, 18, 8)], {
      repRange: DPR_PROFILES.accessory.repRange,
      preset: DPR_PRESETS.moderate,
      increment: 5,
      now: day(30),
      profile: DPR_PROFILES.accessory,
    });
    expect(log.map((entry) => [entry.decision.call, entry.decision.weight])).toEqual([
      ["increase", 25],
      ["hold", 20],
    ]);
  });
});

/**
 * v1 vs v2 on one fixture (issue #908): a squat run as a top set + back-offs,
 * a row on 8–12 and a lateral raise on 10–20, each followed the way a lifter
 * on that profile trains. Logged with the PR's numbers.
 */
describe("backtest: v1 vs v2 engine", () => {
  const history: DprHistoryEntry[] = [];
  const add = (exerciseId: string, n: number, repRange: RepRange, sets: DprSet[]) =>
    history.push({ exerciseId, date: day(n), repRange, sets });
  // Squat: one top set at RPE 7.5–8.5 and two back-offs at 90%, 5 lb a session or two.
  const squatTops = [
    [225, 5, 7.5],
    [230, 5, 8],
    [235, 5, 8],
    [240, 4, 8.5],
    [240, 5, 8],
    [245, 5, 8.5],
    [245, 5, 8],
    [250, 4, 8.5],
  ] as const;
  squatTops.forEach(([top, reps, rpe], i) =>
    add("squat", i * 3, { low: 3, high: 6 }, [
      working(top, reps, rpe),
      working(top - 25, 6, 7),
      working(top - 25, 6, 7.5),
    ]),
  );
  // Row: double progression on 8–12, up 5 lb after 3×12.
  const rowSessions = [
    [135, 9],
    [135, 10],
    [135, 11],
    [135, 12],
    [140, 9],
    [140, 10],
    [140, 11],
    [140, 12],
  ] as const;
  rowSessions.forEach(([weight, reps], i) =>
    add("row", i * 3 + 1, { low: 8, high: 12 }, [
      working(weight, reps, 8),
      working(weight, reps, 8),
      working(weight, reps, 8.5),
    ]),
  );
  // Raise: 20 lb from 12 reps to 20, then 25 lb.
  [12, 14, 15, 17, 18, 20, 11, 12].forEach((reps, i) => {
    const weight = i < 6 ? 20 : 25;
    add("raise", i * 3 + 2, { low: 10, high: 20 }, [
      working(weight, reps, 8),
      working(weight, reps, 8.5),
      working(weight, reps, 9),
    ]);
  });

  const profiles: Record<string, DprProfile> = {
    squat: DPR_PROFILES.strength,
    row: DPR_PROFILES.secondary,
    raise: DPR_PROFILES.accessory,
  };
  const options = { preset: DPR_PRESETS.moderate, incrementFor: () => 5 };
  const v1 = summarizeBacktest(backtestHistory(history, options));
  const v2 = summarizeBacktest(
    backtestHistory(history, { ...options, profileFor: (id) => profiles[id] ?? null }),
  );

  it("v2 lands closer to what the lifter did", () => {
    expect(v2.count).toBe(v1.count);
    expect(v2.meanAbsWeightError ?? 0).toBeLessThanOrEqual(v1.meanAbsWeightError ?? 0);
    expect(v2.withinOneStep ?? 0).toBeGreaterThanOrEqual(v1.withinOneStep ?? 0);
    expect(v2.meanAbsRepsError ?? 0).toBeLessThan(v1.meanAbsRepsError ?? 0);
  });
});
