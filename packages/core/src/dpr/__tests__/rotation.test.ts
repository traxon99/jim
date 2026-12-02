import { describe, expect, it } from "vitest";
import type { InjuryLike } from "../../injuries/effects";
import {
  type DprRotationInput,
  type RotationLift,
  type RotationSession,
  automaticRotationCount,
  computeRotation,
  isValidRotationConfig,
  liftMuscleGroups,
  movementPattern,
  parseRotationConfig,
  rotationSessions,
  rotationWeekOf,
} from "../rotation";

// 2026-01-05 is a Monday; weeks start Monday (weekStart 1).
const START = "2026-01-05";

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

const lift = (
  id: string,
  tier: RotationLift["tier"],
  primaryMuscles: string[],
  extra: Partial<RotationLift> = {},
): RotationLift => ({
  id,
  name: extra.name ?? id,
  tier,
  mechanic: tier === "accessory" ? "isolation" : "compound",
  primaryMuscles,
  secondaryMuscles: [],
  ...extra,
});

/** A lift with its own muscle group and no pattern, so nothing clashes. */
const solo = (id: string, tier: RotationLift["tier"] = "accessory") =>
  lift(id, tier, [`muscle-${id}`]);

/** Every lift trained on Monday and Thursday from `weeks` before START until `until`. */
function trainEveryWeek(
  lifts: readonly RotationLift[],
  until: string,
  skip: (id: string, week: string) => boolean = () => false,
): RotationSession[] {
  const sessions: RotationSession[] = [];
  for (let week = addDays(START, -7); week <= until; week = addDays(week, 7)) {
    for (const l of lifts) {
      if (skip(l.id, week)) continue;
      for (const offset of [0, 3]) {
        const day = addDays(week, offset);
        if (day < until) sessions.push({ exerciseId: l.id, day, weighted: true });
      }
    }
  }
  return sessions;
}

function rotation(overrides: Partial<DprRotationInput> & { lifts: readonly RotationLift[] }) {
  const today = overrides.today ?? START;
  return computeRotation({
    sessions: trainEveryWeek(overrides.lifts, today),
    level: "intermediate",
    startDay: START,
    today,
    weekStart: 1,
    ...overrides,
  });
}

const pushedIds = (r: ReturnType<typeof computeRotation>) =>
  r.lifts.filter((l) => l.pushed).map((l) => l.exerciseId);

describe("rotationWeekOf", () => {
  it("finds the week's first day for the user's week start", () => {
    expect(rotationWeekOf("2026-01-08", 1)).toBe("2026-01-05");
    expect(rotationWeekOf("2026-01-05", 1)).toBe("2026-01-05");
    expect(rotationWeekOf("2026-01-08", 0)).toBe("2026-01-04");
    expect(rotationWeekOf("2026-01-04", 1)).toBe("2025-12-29");
  });
});

describe("movementPattern and muscle groups", () => {
  it.each([
    ["Barbell Squat", "squat"],
    ["Leg Press", "squat"],
    ["Bulgarian Split Squat", "squat"],
    ["Barbell Deadlift", "hinge"],
    ["Romanian Deadlift", "hinge"],
    ["Barbell Hip Thrust", "hinge"],
    ["Barbell Bench Press - Medium Grip", "horizontal_push"],
    ["Dips - Chest Version", "horizontal_push"],
    ["Standing Military Press", "vertical_push"],
    ["Dumbbell Shoulder Press", "vertical_push"],
    ["Pullups", "vertical_pull"],
    ["Pull Up", "vertical_pull"],
    ["Wide-Grip Lat Pulldown", "vertical_pull"],
    ["Bent Over Barbell Row", "horizontal_pull"],
    ["Farmer's Walk", "carry"],
  ])("%s is %s", (name, pattern) => {
    expect(movementPattern({ name, mechanic: "compound" })).toBe(pattern);
  });

  it("gives isolation work no pattern", () => {
    expect(movementPattern({ name: "Leg Extensions Squat", mechanic: "isolation" })).toBeNull();
  });

  it("groups primary muscles into major groups", () => {
    expect(liftMuscleGroups({ primaryMuscles: ["lats", "middle back"] })).toEqual(["back"]);
    expect(liftMuscleGroups({ primaryMuscles: ["hamstrings", "quadriceps"] })).toEqual([
      "posterior",
      "quads",
    ]);
  });
});

describe("rotation config", () => {
  it("parses a stored config and drops what's malformed", () => {
    expect(parseRotationConfig(null)).toEqual({ count: null, pins: [], skips: [] });
    expect(
      parseRotationConfig({
        count: 4,
        pins: ["a", "a", 3, ""],
        skips: [
          { exerciseId: "b", week: "2026-01-05" },
          { exerciseId: "b", week: "2026-01-05" },
          { exerciseId: "c", week: "soon" },
        ],
      }),
    ).toEqual({ count: 4, pins: ["a"], skips: [{ exerciseId: "b", week: "2026-01-05" }] });
    expect(parseRotationConfig({ count: 0 }).count).toBeNull();
    expect(parseRotationConfig({ count: 2.5 }).count).toBeNull();
  });

  it("validates a settings patch", () => {
    expect(isValidRotationConfig({})).toBe(true);
    expect(isValidRotationConfig({ count: null, pins: ["a"], skips: [] })).toBe(true);
    expect(isValidRotationConfig({ count: 0 })).toBe(false);
    expect(isValidRotationConfig({ pins: "a" })).toBe(false);
    expect(isValidRotationConfig({ skips: [{ exerciseId: "a", week: "x" }] })).toBe(false);
    expect(isValidRotationConfig([])).toBe(false);
  });
});

describe("computeRotation", () => {
  it("pushes about a third of the lifts, main lifts first", () => {
    const lifts = [
      lift("squat", "main", ["quadriceps"], { name: "Barbell Squat" }),
      lift("bench", "main", ["chest"], { name: "Barbell Bench Press" }),
      lift("row", "secondary", ["middle back"], { name: "Barbell Row" }),
      lift("ohp", "main", ["shoulders"], { name: "Military Press" }),
      solo("curl"),
      solo("pushdown"),
    ];
    const r = rotation({ lifts });
    expect(r.rotating).toBe(true);
    expect(r.automatic).toBe(true);
    expect(r.count).toBe(2);
    expect(pushedIds(r)).toEqual(["squat", "bench"]);
    expect(r.lifts.find((l) => l.exerciseId === "row")?.reason).toBe("held");
  });

  it("never pushes two lifts of one muscle group or movement pattern", () => {
    const lifts = [
      lift("squat", "main", ["quadriceps"], { name: "Barbell Squat" }),
      lift("press", "secondary", ["quadriceps"], { name: "Leg Press" }),
      lift("split", "secondary", ["glutes"], { name: "Bulgarian Split Squat" }),
      lift("bench", "main", ["chest"], { name: "Barbell Bench Press" }),
      lift("dl", "main", ["lower back"], { name: "Barbell Deadlift" }),
      lift("rdl", "secondary", ["hamstrings"], { name: "Romanian Deadlift" }),
    ];
    for (let week = 0; week < 8; week++) {
      const r = rotation({
        lifts,
        today: addDays(START, week * 7 + 1),
        config: { count: null, pins: [], skips: [] },
      });
      const pushed = lifts.filter((l) => pushedIds(r).includes(l.id));
      const patterns = pushed.map((l) => movementPattern(l)).filter(Boolean);
      const groups = pushed.flatMap((l) => liftMuscleGroups(l));
      expect(new Set(patterns).size).toBe(patterns.length);
      expect(new Set(groups).size).toBe(groups.length);
    }
  });

  it("pushes every lift within ⌈lifts ÷ pushed⌉ weeks when tiers are equal", () => {
    const lifts = Array.from({ length: 9 }, (_, i) => solo(`l${i}`));
    const pushedSince = new Map(lifts.map((l) => [l.id, 0]));
    const config = { count: 3, pins: [], skips: [] };
    for (let week = 0; week < 12; week++) {
      const r = rotation({ lifts, config, today: addDays(START, week * 7 + 1) });
      expect(pushedIds(r)).toHaveLength(3);
      for (const l of lifts) {
        const waited = pushedIds(r).includes(l.id) ? 0 : (pushedSince.get(l.id) ?? 0) + 1;
        pushedSince.set(l.id, waited);
        expect(waited).toBeLessThan(3);
      }
    }
  });

  it("pushes main lifts about twice as often as accessories", () => {
    const lifts = [
      solo("m1", "main"),
      solo("m2", "main"),
      solo("a1"),
      solo("a2"),
      solo("a3"),
      solo("a4"),
    ];
    const config = { count: 2, pins: [], skips: [] };
    const times = new Map(lifts.map((l) => [l.id, 0]));
    const lastPushed = new Map(lifts.map((l) => [l.id, -1]));
    for (let week = 0; week < 24; week++) {
      const r = rotation({ lifts, config, today: addDays(START, week * 7 + 1) });
      for (const id of pushedIds(r)) {
        times.set(id, (times.get(id) ?? 0) + 1);
        // Even accessories come round within twice ⌈6 ÷ 2⌉ weeks.
        expect(week - (lastPushed.get(id) ?? -1)).toBeLessThanOrEqual(6);
        lastPushed.set(id, week);
      }
    }
    // …and every lift was pushed in the last six weeks too.
    for (const l of lifts) expect(lastPushed.get(l.id) ?? -1).toBeGreaterThanOrEqual(24 - 6);
    const main = (times.get("m1") ?? 0) + (times.get("m2") ?? 0);
    const accessory = ["a1", "a2", "a3", "a4"].reduce((n, id) => n + (times.get(id) ?? 0), 0);
    expect(main / 2).toBeGreaterThan(((accessory / 4) * 3) / 2);
  });

  it("is deterministic", () => {
    const lifts = Array.from({ length: 7 }, (_, i) => solo(`l${i}`, i < 2 ? "main" : "accessory"));
    const input = { lifts, today: addDays(START, 30) };
    expect(rotation(input)).toEqual(rotation(input));
  });

  it("turns rotation off for a novice", () => {
    const lifts = [solo("a"), solo("b"), solo("c"), solo("d", "main")];
    const r = rotation({ lifts, level: "novice" });
    expect(r.rotating).toBe(false);
    expect(r.cadenceWeeks).toBeNull();
    expect(pushedIds(r)).toEqual(["a", "b", "c", "d"]);
    expect(r.lifts.every((l) => l.reason === "all")).toBe(true);
  });

  it("keeps an advanced lifter's pushed lifts for a two-week wave", () => {
    const lifts = Array.from({ length: 6 }, (_, i) => solo(`l${i}`));
    const config = { count: 2, pins: [], skips: [] };
    const weeks = [0, 1, 2, 3].map((w) =>
      pushedIds(rotation({ lifts, config, level: "advanced", today: addDays(START, w * 7 + 1) })),
    );
    expect(weeks[1]).toEqual(weeks[0]);
    expect(weeks[3]).toEqual(weeks[2]);
    expect(weeks[2]).not.toEqual(weeks[0]);
  });

  it("keeps a pushed lift that wasn't trained pushed the next week", () => {
    const lifts = Array.from({ length: 6 }, (_, i) => solo(`l${i}`));
    const config = { count: 2, pins: [], skips: [] };
    const first = pushedIds(rotation({ lifts, config, today: addDays(START, 1) }));
    const missed = first[0] as string;
    const today = addDays(START, 8);
    const r = rotation({
      lifts,
      config,
      today,
      sessions: trainEveryWeek(lifts, today, (id, week) => id === missed && week === START),
    });
    expect(pushedIds(r)).toContain(missed);
    expect(r.lifts.find((l) => l.exerciseId === missed)?.reason).toBe("carried");
    expect(pushedIds(r)).not.toContain(first[1]);
  });

  it("doesn't count a week with a sick day", () => {
    const lifts = Array.from({ length: 6 }, (_, i) => solo(`l${i}`));
    const config = { count: 2, pins: [], skips: [] };
    const first = pushedIds(rotation({ lifts, config, today: addDays(START, 1) }));
    const r = rotation({ lifts, config, today: addDays(START, 8), sickDays: [addDays(START, 2)] });
    expect(pushedIds(r)).toEqual(first);
    expect(r.lifts.every((l) => l.credit === 0)).toBe(true);
  });

  it("doesn't count a week with no training", () => {
    const lifts = Array.from({ length: 6 }, (_, i) => solo(`l${i}`));
    const config = { count: 2, pins: [], skips: [] };
    const first = pushedIds(rotation({ lifts, config, today: addDays(START, 1) }));
    const today = addDays(START, 8);
    const r = rotation({
      lifts,
      config,
      today,
      sessions: trainEveryWeek(lifts, today, (_, week) => week === START),
    });
    expect(pushedIds(r)).toEqual(first);
  });

  it("always pushes a pin and holds a skip for its week", () => {
    const lifts = Array.from({ length: 6 }, (_, i) => solo(`l${i}`));
    const r = rotation({
      lifts,
      config: { count: 2, pins: ["l5"], skips: [{ exerciseId: "l0", week: START }] },
    });
    expect(pushedIds(r)).toEqual(["l1", "l5"]);
    expect(r.lifts.find((l) => l.exerciseId === "l5")?.reason).toBe("pinned");
    expect(r.lifts.find((l) => l.exerciseId === "l0")?.reason).toBe("skipped");
    // Next week the skip is over.
    const next = rotation({
      lifts,
      config: { count: 2, pins: ["l5"], skips: [{ exerciseId: "l0", week: START }] },
      today: addDays(START, 7),
    });
    expect(pushedIds(next)).toContain("l0");
  });

  it("holds disliked lifts, lifts without a weight, and lifts an injury holds", () => {
    const lifts = [
      lift("bench", "main", ["chest"], { name: "Barbell Bench Press" }),
      lift("squat", "main", ["quadriceps"], { name: "Barbell Squat", preference: "dislike" }),
      lift("ohp", "main", ["shoulders"], { name: "Military Press" }),
      lift("row", "secondary", ["middle back"], { name: "Barbell Row" }),
      solo("curl"),
      solo("new"),
    ];
    const injuries: InjuryLike[] = [
      {
        id: "i1",
        area: "chest",
        side: null,
        startedOn: addDays(START, -3),
        healedOn: null,
        deletedAt: null,
      },
      {
        id: "i2",
        area: "neck",
        side: null,
        startedOn: addDays(START, -3),
        healedOn: null,
        deletedAt: null,
        exerciseRules: [{ exerciseId: "ohp", effect: "avoid" }],
      },
    ];
    const sessions = trainEveryWeek(lifts, START).filter((s) => s.exerciseId !== "new");
    const r = rotation({ lifts, injuries, sessions, config: { count: 6, pins: [], skips: [] } });
    const reasons = Object.fromEntries(r.lifts.map((l) => [l.exerciseId, l.reason]));
    expect(reasons).toEqual({
      bench: "injured",
      squat: "disliked",
      ohp: "injured",
      row: "rotation",
      curl: "rotation",
      new: "no_weight",
    });
    expect(r.count).toBe(2);
  });

  it("brings a healed lift back held until it's calibrated (or trained twice)", () => {
    const lifts = [lift("bench", "main", ["chest"], { name: "Barbell Bench Press" }), solo("curl")];
    const injuries: InjuryLike[] = [
      {
        id: "i1",
        area: "chest",
        side: null,
        startedOn: addDays(START, -20),
        healedOn: addDays(START, 1),
        deletedAt: null,
      },
    ];
    const healedWeek = rotation({
      lifts,
      injuries,
      config: { count: 2, pins: [], skips: [] },
      today: addDays(START, 2),
      sessions: [
        { exerciseId: "bench", day: addDays(START, -30), weighted: true },
        ...trainEveryWeek(lifts, START).filter((s) => s.exerciseId === "curl"),
      ],
    });
    expect(healedWeek.lifts[0]?.reason).toBe("returning");
    const config = { count: 2, pins: [], skips: [] };
    // One plain session since healing (START + 3) isn't enough…
    const once = rotation({ lifts, injuries, config, today: addDays(START, 8) });
    expect(once.lifts[0]?.reason).toBe("returning");
    // …a calibration set is (issue #912)…
    const calibrated = rotation({
      lifts,
      injuries,
      config,
      today: addDays(START, 8),
      sessions: trainEveryWeek(lifts, addDays(START, 8)).map((s) =>
        s.exerciseId === "bench" && s.day === addDays(START, 3) ? { ...s, calibrated: true } : s,
      ),
    });
    expect(calibrated.lifts[0]?.pushed).toBe(true);
    // …and so are two sessions, so a lift never asked to calibrate isn't held for good.
    const twice = rotation({ lifts, injuries, config, today: addDays(START, 15) });
    expect(twice.lifts[0]?.reason).not.toBe("returning");
  });

  it("pushes nothing in a deload week", () => {
    const lifts = Array.from({ length: 4 }, (_, i) => solo(`l${i}`));
    const r = rotation({ lifts, deloadFrom: START });
    expect(pushedIds(r)).toEqual([]);
    expect(r.lifts.every((l) => l.reason === "deload")).toBe(true);
  });

  it("pushes nothing in a deload week inside the block, then rotates on (issue #915)", () => {
    const lifts = Array.from({ length: 4 }, (_, i) => solo(`l${i}`));
    const r = rotation({ lifts, deloadWeeks: [START] });
    expect(pushedIds(r)).toEqual([]);
    expect(r.lifts.every((l) => l.reason === "deload")).toBe(true);
    const later = rotation({
      lifts,
      deloadWeeks: [START],
      sessions: trainEveryWeek(lifts, addDays(START, 7)),
      today: addDays(START, 7),
    });
    expect(pushedIds(later).length).toBeGreaterThan(0);
  });
});

describe("automaticRotationCount", () => {
  it("is about a third, capped by muscle groups", () => {
    expect(automaticRotationCount([])).toBe(0);
    expect(automaticRotationCount(Array.from({ length: 15 }, (_, i) => solo(`l${i}`)))).toBe(5);
    const sameMuscle = Array.from({ length: 9 }, (_, i) => lift(`l${i}`, "accessory", ["chest"]));
    expect(automaticRotationCount(sameMuscle)).toBe(1);
  });
});

describe("rotationSessions", () => {
  it("marks a session weighted when a working set had a weight", () => {
    const date = new Date("2026-01-05T15:00:00Z");
    const sessions = rotationSessions(
      [
        {
          exerciseId: "a",
          date,
          sets: [{ kind: "working", weight: 100, reps: 5, rpe: null }],
        },
        { exerciseId: "b", date, sets: [{ kind: "warmup", weight: 50, reps: 5, rpe: null }] },
      ] as never,
      (d) => d.toISOString().slice(0, 10),
    );
    expect(sessions).toEqual([
      { exerciseId: "a", day: "2026-01-05", weighted: true, calibrated: false },
      { exerciseId: "b", day: "2026-01-05", weighted: false, calibrated: false },
    ]);
  });
});
