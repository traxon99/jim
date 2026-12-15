import { describe, expect, it } from "vitest";
import {
  type AchievementInput,
  type AchievementSet,
  achievementsEarnedInSession,
  deriveAchievements,
  plateLoad,
  platesPerSide,
  trainingStreak,
  weekSeals,
  weeklyStreakTarget,
} from "../achievements";
import { startOfWeek } from "../week-grouping";

// Local-time dates, since week boundaries are local (startOfWeek).
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe("weeklyStreakTarget", () => {
  it("is one workout a week with no active program", () => {
    expect(weeklyStreakTarget(null)).toBe(1);
  });

  it("counts distinct scheduled weekdays in a weekly program", () => {
    expect(
      weeklyStreakTarget({
        mode: "weekly",
        items: [
          { weekday: 1, deletedAt: null },
          { weekday: 3, deletedAt: null },
          { weekday: 3, deletedAt: null },
          { weekday: 5, deletedAt: new Date() },
        ],
      }),
    ).toBe(2);
  });

  it("uses a sequence's length, capped at a week", () => {
    const item = { weekday: null, deletedAt: null };
    expect(weeklyStreakTarget({ mode: "sequence", items: [item, item, item] })).toBe(3);
    expect(weeklyStreakTarget({ mode: "sequence", items: Array(9).fill(item) })).toBe(7);
    expect(weeklyStreakTarget({ mode: "sequence", items: [] })).toBe(1);
  });

  it("doesn't count rest days as planned workouts", () => {
    const workout = { routineId: "a", weekday: 1, deletedAt: null };
    const rest = { routineId: null, weekday: 3, deletedAt: null };
    expect(weeklyStreakTarget({ mode: "weekly", items: [workout, rest] })).toBe(1);
    expect(weeklyStreakTarget({ mode: "sequence", items: [workout, rest, workout] })).toBe(2);
  });
});

describe("trainingStreak", () => {
  // Weeks start Monday (weekStart = 1). 2026-09-28 is a Monday.
  const now = day(2026, 9, 30);

  it("splits weeks in a given time zone, as the server does (#738)", () => {
    // Sunday 2026-09-27 at 21:00 in Chicago is already Monday in UTC.
    const lateSunday = new Date("2026-09-28T02:00:00Z");
    const wednesday = new Date("2026-09-30T17:00:00Z");
    const chicago = trainingStreak([lateSunday, wednesday], 1, 1, wednesday, "America/Chicago");
    expect(chicago).toEqual({ weeklyTarget: 1, current: 2, longest: 2, thisWeek: 1 });
    const utc = trainingStreak([lateSunday, wednesday], 1, 1, wednesday, "UTC");
    expect(utc).toEqual({ weeklyTarget: 1, current: 1, longest: 1, thisWeek: 2 });
  });

  it("lowers a week's target by its sick days (#779)", () => {
    // Target 2. Week of 9-21 has one workout and one sick day, so it counts.
    const workouts = [day(2026, 9, 14), day(2026, 9, 16), day(2026, 9, 21), day(2026, 9, 28)];
    expect(trainingStreak(workouts, 2, 1, now).current).toBe(0);
    const streak = trainingStreak(workouts, 2, 1, now, undefined, [
      day(2026, 9, 23),
      day(2026, 9, 29),
    ]);
    expect(streak).toEqual({ weeklyTarget: 2, current: 3, longest: 3, thisWeek: 1 });
  });

  it("bridges a fully sick week without counting it (#779)", () => {
    // Target 1: the week of 9-21 has no workout but a sick day.
    const workouts = [day(2026, 9, 14), day(2026, 9, 28)];
    expect(trainingStreak(workouts, 1, 1, now).current).toBe(1);
    const streak = trainingStreak(workouts, 1, 1, now, undefined, [day(2026, 9, 22)]);
    expect(streak).toEqual({ weeklyTarget: 1, current: 2, longest: 2, thisWeek: 1 });
  });

  it("counts consecutive weeks meeting the target", () => {
    const streak = trainingStreak(
      [
        day(2026, 9, 14),
        day(2026, 9, 16),
        day(2026, 9, 21),
        day(2026, 9, 23),
        day(2026, 9, 28),
        day(2026, 9, 29),
      ],
      2,
      1,
      now,
    );
    expect(streak).toEqual({ weeklyTarget: 2, current: 3, longest: 3, thisWeek: 2 });
  });

  it("doesn't break on a current week that's still short of the target", () => {
    const streak = trainingStreak(
      [day(2026, 9, 15), day(2026, 9, 22), day(2026, 9, 28)],
      2,
      1,
      now,
    );
    expect(streak.current).toBe(0);
    const lenient = trainingStreak([day(2026, 9, 15), day(2026, 9, 22)], 1, 1, now);
    expect(lenient.current).toBe(2);
    expect(lenient.thisWeek).toBe(0);
  });

  it("resets after a missed week but remembers the longest run", () => {
    const streak = trainingStreak(
      [day(2026, 8, 31), day(2026, 9, 7), day(2026, 9, 10), day(2026, 9, 22)],
      1,
      1,
      now,
    );
    expect(streak.current).toBe(1);
    expect(streak.longest).toBe(2);
  });

  it("is all zeros with no history", () => {
    expect(trainingStreak([], 3, 0, now)).toEqual({
      weeklyTarget: 3,
      current: 0,
      longest: 0,
      thisWeek: 0,
    });
  });
});

describe("plate helpers", () => {
  it("maps plates a side to bar load and back", () => {
    expect(plateLoad(1, "lb")).toBe(135);
    expect(plateLoad(4, "lb")).toBe(405);
    expect(plateLoad(2, "kg")).toBe(100);
    expect(platesPerSide(135, "lb")).toBe(1);
    expect(platesPerSide(314, "lb")).toBe(2);
    expect(platesPerSide(315, "lb")).toBe(3);
    expect(platesPerSide(95, "lb")).toBe(0);
  });
});

function set(overrides: Partial<AchievementSet> = {}): AchievementSet {
  return {
    sessionId: "s1",
    completedAt: day(2026, 9, 1),
    weight: 100,
    reps: 5,
    barbell: true,
    ...overrides,
  };
}

function input(overrides: Partial<AchievementInput> = {}): AchievementInput {
  return {
    workouts: [{ sessionId: "s1", endedAt: day(2026, 9, 1) }],
    sets: [],
    units: "lb",
    bodyweight: null,
    strengthProfile: null,
    strengthRecords: [],
    ...overrides,
  };
}

const byId = (list: ReturnType<typeof deriveAchievements>, id: string) =>
  list.find((achievement) => achievement.id === id);

describe("deriveAchievements", () => {
  it("shows nothing for someone with no finished workouts", () => {
    expect(deriveAchievements(input({ workouts: [] }))).toEqual([]);
  });

  it("dates workout-count milestones to the Nth workout and tracks progress", () => {
    const workouts = Array.from({ length: 12 }, (_, i) => ({
      sessionId: `s${i + 1}`,
      endedAt: day(2026, 8, i + 1),
    }));
    const list = deriveAchievements(input({ workouts: [...workouts].reverse() }));
    expect(byId(list, "workouts-1")?.sessionId).toBe("s1");
    expect(byId(list, "workouts-10")).toMatchObject({
      sessionId: "s10",
      achievedAt: day(2026, 8, 10),
    });
    expect(byId(list, "workouts-25")).toMatchObject({
      achievedAt: null,
      progress: { current: 12, target: 25 },
    });
  });

  it("dates a volume milestone to the set that crossed it", () => {
    const list = deriveAchievements(
      input({
        sets: [
          set({ sessionId: "a", completedAt: day(2026, 9, 1), weight: 200, reps: 25 }),
          set({ sessionId: "b", completedAt: day(2026, 9, 2), weight: 100, reps: 50 }),
        ],
      }),
    );
    expect(byId(list, "volume-10000")).toMatchObject({
      sessionId: "b",
      achievedAt: day(2026, 9, 2),
    });
    expect(byId(list, "volume-100000")?.progress).toEqual({ current: 10000, target: 100000 });
  });

  it("only counts barbell sets with reps toward plate and bodyweight milestones", () => {
    const list = deriveAchievements(
      input({
        bodyweight: 180,
        sets: [
          set({ sessionId: "press", weight: 400, barbell: false }),
          set({ sessionId: "miss", weight: 225, reps: 0, completedAt: day(2026, 9, 2) }),
          set({ sessionId: "squat", weight: 225, completedAt: day(2026, 9, 3) }),
        ],
      }),
    );
    expect(byId(list, "plates-1")?.sessionId).toBe("squat");
    expect(byId(list, "plates-2")?.sessionId).toBe("squat");
    expect(byId(list, "plates-3")?.achievedAt).toBeNull();
    expect(byId(list, "bodyweight-1")?.sessionId).toBe("squat");
    expect(byId(list, "bodyweight-1.5")?.achievedAt).toBeNull();
  });

  it("skips bodyweight and strength milestones without a profile", () => {
    const list = deriveAchievements(input());
    expect(list.some((a) => a.category === "bodyweight" || a.category === "strength")).toBe(false);
  });

  it("dates strength tiers to the first 1RM record reaching them", () => {
    const list = deriveAchievements(
      input({
        strengthProfile: { sex: "male", bodyweight: 180 },
        strengthRecords: [
          { lift: "squat", oneRepMax: 1000, achievedAt: day(2026, 9, 5), sessionId: "late" },
          { lift: "squat", oneRepMax: 200, achievedAt: day(2026, 9, 1), sessionId: "early" },
        ],
      }),
    );
    expect(byId(list, "strength-beginner")?.sessionId).toBe("early");
    expect(byId(list, "strength-elite")?.sessionId).toBe("late");
  });

  it("judges each lift against the bodyweight on its date", () => {
    const bodyweightOn = (date: Date) => (date.getTime() < day(2026, 9, 3).getTime() ? 240 : 200);
    const list = deriveAchievements(
      input({
        bodyweight: 180,
        bodyweightOn,
        sets: [
          set({ sessionId: "heavy-me", weight: 225, completedAt: day(2026, 9, 2) }),
          set({ sessionId: "lighter-me", weight: 225, completedAt: day(2026, 9, 3) }),
        ],
        strengthProfile: { sex: "male", bodyweight: 180 },
        strengthRecords: [
          { lift: "squat", oneRepMax: 1000, achievedAt: day(2026, 9, 5), sessionId: "elite" },
        ],
      }),
    );
    expect(byId(list, "bodyweight-1")?.sessionId).toBe("lighter-me");
    expect(byId(list, "strength-elite")?.sessionId).toBe("elite");

    const heavier = deriveAchievements(
      input({
        strengthProfile: { sex: "male", bodyweight: 180 },
        bodyweightOn: () => 400,
        strengthRecords: [
          { lift: "squat", oneRepMax: 500, achievedAt: day(2026, 9, 5), sessionId: "s" },
        ],
      }),
    );
    const lighter = deriveAchievements(
      input({
        strengthProfile: { sex: "male", bodyweight: 180 },
        strengthRecords: [
          { lift: "squat", oneRepMax: 500, achievedAt: day(2026, 9, 5), sessionId: "s" },
        ],
      }),
    );
    const earned = (l: typeof list) =>
      l.filter((a) => a.category === "strength" && a.achievedAt).length;
    expect(earned(heavier)).toBeLessThan(earned(lighter));
  });

  it("picks out what one workout earned", () => {
    const list = deriveAchievements(
      input({ sets: [set({ sessionId: "s1", weight: 135, reps: 1 })] }),
    );
    expect(achievementsEarnedInSession(list, "s1").map((a) => a.id)).toEqual([
      "workouts-1",
      "plates-1",
    ]);
    expect(achievementsEarnedInSession(list, "other")).toEqual([]);
  });
});

describe("weekSeals (issue #950)", () => {
  // Weeks start Sunday; "now" is Monday Dec 14 2026.
  const now = new Date(2026, 11, 14, 12);
  const at = (d: number) => new Date(2026, 11, d, 9);
  const week = (d: number) => startOfWeek(new Date(2026, 11, d), 0).getTime();

  it("seals a week that meets the target and leaves the current week open", () => {
    const seals = weekSeals([at(6), at(7), at(9), at(13)], 3, 0, now);
    expect(seals.get(week(6))).toEqual({ seal: "sealed", count: 3, needed: 3 });
    expect(seals.get(week(13))).toEqual({ seal: "open", count: 1, needed: 3 });
  });

  it("marks a short past week missed", () => {
    expect(weekSeals([at(1)], 3, 0, now).get(week(1))?.seal).toBe("missed");
  });

  it("lowers the target by one per sick day, like the streak", () => {
    const seals = weekSeals([at(1), at(2)], 3, 0, now, [at(3)]);
    expect(seals.get(week(1))).toEqual({ seal: "sealed", count: 2, needed: 2 });
  });

  it("excuses a week too sick to need a workout", () => {
    expect(weekSeals([], 1, 0, now, [at(2)]).get(week(2))?.seal).toBe("excused");
  });
});
