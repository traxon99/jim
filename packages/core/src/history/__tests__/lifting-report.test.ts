import { describe, expect, it } from "vitest";
import {
  type LiftingReportInput,
  type LiftingReportSet,
  buildLiftingReport,
  defaultLiftingReportRange,
  liftingReportRangeError,
  reportWeekStart,
} from "../lifting-report";

const bench = {
  id: "bench",
  name: "Bench Press",
  category: "strength" as const,
  trackingType: "weight_reps",
  primaryMuscles: ["chest"],
  secondaryMuscles: ["triceps"],
};
const squat = {
  id: "squat",
  name: "Squat",
  category: "strength" as const,
  trackingType: "weight_reps",
  primaryMuscles: ["quadriceps"],
  secondaryMuscles: [],
};
const run = {
  id: "run",
  name: "Run",
  category: "cardio" as const,
  primaryMuscles: [],
  secondaryMuscles: [],
};

function set(
  session: string,
  at: string,
  exerciseId: string,
  weight: number,
  reps: number,
  extra: Partial<LiftingReportSet> = {},
): LiftingReportSet {
  return {
    sessionId: session,
    exerciseId,
    completedAt: new Date(at),
    kind: "working",
    weight,
    reps,
    durationSeconds: null,
    rpe: null,
    ...extra,
  };
}

function input(overrides: Partial<LiftingReportInput> = {}): LiftingReportInput {
  return {
    from: "2026-11-01",
    to: "2026-11-14",
    timeZone: "America/Los_Angeles",
    weekStart: 0,
    units: "lb",
    showRpe: true,
    weeklyWorkoutGoal: 2,
    sessions: [
      {
        id: "s1",
        name: "Push",
        startedAt: new Date("2026-11-02T17:00:00Z"),
        endedAt: new Date("2026-11-02T18:00:00Z"),
      },
      {
        id: "s2",
        name: null,
        startedAt: new Date("2026-11-04T17:00:00Z"),
        endedAt: new Date("2026-11-04T17:45:00Z"),
      },
      {
        id: "s3",
        name: "Push",
        startedAt: new Date("2026-11-09T17:00:00Z"),
        endedAt: new Date("2026-11-09T18:10:00Z"),
      },
      // Still open: not a finished workout yet.
      { id: "s4", name: "Open", startedAt: new Date("2026-11-12T17:00:00Z"), endedAt: null },
    ],
    exercises: [bench, squat, run],
    sets: [
      set("s1", "2026-11-02T17:05:00Z", "bench", 45, 10, { kind: "warmup" }),
      set("s1", "2026-11-02T17:10:00Z", "bench", 185, 5, { rpe: 8 }),
      set("s1", "2026-11-02T17:15:00Z", "bench", 185, 5, { rpe: 9 }),
      set("s2", "2026-11-04T17:10:00Z", "squat", 225, 5),
      set("s2", "2026-11-04T17:30:00Z", "run", 0, 0, { durationSeconds: 600 }),
      set("s3", "2026-11-09T17:10:00Z", "bench", 195, 5),
      set("s4", "2026-11-12T17:10:00Z", "bench", 200, 3),
      // Outside the range in Los Angeles (Nov 15 local).
      set("s3", "2026-11-15T20:00:00Z", "bench", 300, 1),
    ],
    prs: [
      {
        exerciseId: "bench",
        kind: "1rm",
        value: 220,
        achievedAt: new Date("2026-11-02T17:15:00Z"),
      },
      {
        exerciseId: "bench",
        kind: "1rm",
        value: 227,
        achievedAt: new Date("2026-11-09T17:10:00Z"),
      },
      // Heaviest-weight PRs aren't shown outside the PR page.
      {
        exerciseId: "bench",
        kind: "weight",
        value: 195,
        achievedAt: new Date("2026-11-09T17:10:00Z"),
      },
    ],
    ...overrides,
  };
}

describe("buildLiftingReport", () => {
  it("summarizes finished workouts and working strength sets in the range", () => {
    const report = buildLiftingReport(input());
    expect(report.summary.workouts).toBe(3);
    // Warm-up, cardio, out-of-range left out; the open workout's set still counts as lifting.
    expect(report.summary.workingSets).toBe(5);
    expect(report.summary.volume).toBe(185 * 5 * 2 + 225 * 5 + 195 * 5 + 200 * 3);
    expect(report.summary.trainingMinutes).toBe(60 + 45 + 70);
    expect(report.summary.workoutsPerWeek).toBe(1.5);
    expect(report.days).toBe(14);
  });

  it("lists every week of the range, rest weeks included, against the goal", () => {
    const report = buildLiftingReport(input());
    expect(report.byWeek.map((week) => [week.weekStart, week.workouts])).toEqual([
      ["2026-11-01", 2],
      ["2026-11-08", 1],
    ]);
    expect(report.summary.weeksOnGoal).toBe(1);
  });

  it("counts sets per muscle, a secondary muscle as half", () => {
    const report = buildLiftingReport(input());
    expect(report.muscles).toEqual([
      { muscle: "chest", sets: 4, setsPerWeek: 2 },
      { muscle: "triceps", sets: 2, setsPerWeek: 1 },
      { muscle: "quadriceps", sets: 1, setsPerWeek: 0.5 },
    ]);
  });

  it("tracks each top lift's e1RM from first to last workout", () => {
    const [top] = buildLiftingReport(input()).topLifts;
    expect(top?.name).toBe("Bench Press");
    expect(top?.workouts).toBe(3);
    expect(top?.series.map((point) => point.date)).toEqual([
      "2026-11-02",
      "2026-11-09",
      "2026-11-12",
    ]);
    expect(top?.firstE1rm).toBeCloseTo(215.8, 1);
    expect(top?.best).toEqual({ weight: 195, reps: 5, date: "2026-11-09" });
    expect(top?.averageRpe).toBe(8.5);
  });

  it("leaves RPE out in Simple mode", () => {
    const [top] = buildLiftingReport(input({ showRpe: false })).topLifts;
    expect(top?.averageRpe).toBeNull();
  });

  it("shows each lift's latest visible PR kind once", () => {
    const report = buildLiftingReport(input());
    expect(report.prs).toEqual([
      { exerciseName: "Bench Press", kind: "1rm", value: 227, date: "2026-11-09" },
    ]);
  });

  it("names untitled workouts by weekday and muscle in the user's zone", () => {
    const report = buildLiftingReport(input());
    expect(report.recentWorkouts.map((workout) => workout.name)).toEqual([
      "Push",
      "Wednesday · Quadriceps",
      "Push",
    ]);
  });
});

describe("liftingReportRangeError", () => {
  it("accepts a range up to 366 days", () => {
    expect(liftingReportRangeError("2026-01-01", "2026-12-31")).toBeNull();
    expect(liftingReportRangeError("2025-01-01", "2026-12-31")).toMatch(/366/);
  });

  it("rejects bad or reversed dates", () => {
    expect(liftingReportRangeError("2026-1-1", "2026-02-01")).toMatch(/YYYY/);
    expect(liftingReportRangeError("2026-02-30", "2026-03-01")).toMatch(/exist/);
    expect(liftingReportRangeError("2026-03-01", "2026-02-01")).toMatch(/after/);
  });
});

describe("report dates", () => {
  it("starts weeks on the user's week start", () => {
    expect(reportWeekStart("2026-11-04", 0)).toBe("2026-11-01");
    expect(reportWeekStart("2026-11-04", 1)).toBe("2026-11-02");
    expect(reportWeekStart("2026-11-01", 1)).toBe("2026-10-26");
  });

  it("defaults to the last 90 days in the user's zone", () => {
    const now = new Date("2026-12-05T03:00:00Z");
    expect(defaultLiftingReportRange(now, "America/Los_Angeles")).toEqual({
      from: "2026-09-06",
      to: "2026-12-04",
    });
  });
});
