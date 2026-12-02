import { describe, expect, it } from "vitest";
import type { DprHistoryEntry, DprSet } from "../decide";
import { blockDeloads } from "../deload";
import { E1RM_FILTER_TUNING } from "../estimate";
import { blockEffectiveEnd, blockHasEnded, liftProgress } from "../lift-status";
import {
  blockLiftGoal,
  firstForecastDate,
  forecastE1rm,
  liftForecast,
  phaseForecastDate,
} from "../phase";
import {
  ROLLING_PHASE_END,
  blockWeekNumber,
  blockWeeksOf,
  isRollingPhase,
  isRunningPhase,
} from "../phase-block";
import type { DprSnapshot } from "../snapshot";
import { mesocycleVolumePlan } from "../volume";

// 2026-01-01 is a Thursday.
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n, 12));
const key = (n: number) => day(n).toISOString().slice(0, 10);
const dayKeyOf = (date: Date) => date.toISOString().slice(0, 10);
const SQUAT = "squat";

const working = (weight: number, reps: number, rpe: number): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});

/** Squat twice a week from `from` to `until`, 5 lb more each week, 3 × 5 @ 8. */
function history(from: number, until: number): DprHistoryEntry[] {
  const entries: DprHistoryEntry[] = [];
  for (let n = from; n < until; n++) {
    if (n % 7 !== 0 && n % 7 !== 3) continue;
    const weight = 225 + Math.floor((n - from) / 7) * 5;
    entries.push({
      exerciseId: SQUAT,
      date: day(n),
      repRange: { low: 3, high: 6 },
      sets: [working(weight, 5, 8), working(weight, 5, 8), working(weight, 5, 8)],
    });
  }
  return entries;
}

function snapshot(entries: DprHistoryEntry[]): DprSnapshot {
  return {
    history: entries,
    routineRanges: [],
    usageRows: [],
    firstSessionAt: entries[0]?.date ?? null,
    completedSessionCount: entries.length,
  };
}

const phase = {
  startedAt: day(0),
  weeks: 0,
  endsAt: ROLLING_PHASE_END,
  status: "active" as const,
  rolling: true,
  experience: "intermediate" as const,
};

describe("rolling phases (issue #917)", () => {
  it("tells a phase from a fixed block, and a running phase from an ended one", () => {
    expect(isRollingPhase(phase)).toBe(true);
    expect(isRollingPhase({ rolling: null })).toBe(false);
    expect(isRunningPhase(phase)).toBe(true);
    expect(isRunningPhase({ ...phase, endsAt: day(40) })).toBe(false);
  });

  it("counts a running phase's weeks on, with no cap", () => {
    expect(blockWeekNumber(phase, day(0))).toBe(1);
    expect(blockWeekNumber(phase, day(100))).toBe(15);
    expect(blockWeeksOf(phase, day(100))).toBe(15);
    // An ended phase ran from its start to its end, before its own deload week.
    expect(blockWeeksOf({ ...phase, endsAt: day(42) }, day(100))).toBe(6);
    expect(blockWeeksOf({ ...phase, status: "deload", endsAt: day(49) }, day(100))).toBe(6);
    // A fixed block keeps its length.
    const fixed = { ...phase, rolling: false, weeks: 8, endsAt: day(56) };
    expect(blockWeeksOf(fixed, day(100))).toBe(8);
    expect(blockWeekNumber(fixed, day(100))).toBe(8);
  });

  it("never ends on its own, only once the lifter ends it", () => {
    const snap = snapshot(history(0, 400));
    expect(blockHasEnded(phase, snap, [SQUAT], day(400))).toBe(false);
    const ended = { ...phase, endsAt: day(90) };
    expect(blockHasEnded(ended, snap, [SQUAT], day(91))).toBe(true);
    expect(blockEffectiveEnd(ended, snap, [SQUAT], day(91))).toEqual(day(90));
  });

  it("keeps scheduling deload weeks for as long as it runs", () => {
    const snap = snapshot(history(0, 120));
    const plan = blockDeloads({
      block: phase,
      liftIds: [SQUAT],
      snapshot: snap,
      settings: { experience: "intermediate" },
      rotation: null,
      weekStart: 4,
      dayKeyOf,
      now: day(100),
    });
    expect(plan.weeks.map((week) => week.week)).toEqual([key(35), key(77)]);
    expect(plan.next).toBe(key(119));
    expect(phaseForecastDate(plan, day(100))).toEqual(new Date(`${key(119)}T12:00:00Z`));
  });

  it("forecasts the goal from the e1RM estimate at the expected weekly rate", () => {
    expect(forecastE1rm(300, "intermediate", 4)).toBe(
      Math.round(300 * (1 + E1RM_FILTER_TUNING.weeklyRate.intermediate * 4) * 100) / 100,
    );
    expect(forecastE1rm(300, "novice", 4)).toBeGreaterThan(forecastE1rm(300, "advanced", 4));
    expect(firstForecastDate("advanced", day(0))).toEqual(day(28));

    const snap = snapshot(history(0, 28));
    const forecast = liftForecast({
      snapshot: snap,
      exerciseId: SQUAT,
      level: "intermediate",
      at: day(56),
      now: day(28),
    });
    expect(forecast).not.toBeNull();
    const now = liftForecast({
      snapshot: snap,
      exerciseId: SQUAT,
      level: "intermediate",
      at: day(28),
      now: day(28),
    });
    expect(forecast?.e1rm).toBeGreaterThan(now?.e1rm ?? Number.POSITIVE_INFINITY);
    // The band widens with the weeks ahead.
    const width = (f: typeof forecast) => (f ? f.band.high - f.band.low : 0);
    expect(width(forecast)).toBeGreaterThan(width(now));
    expect(
      liftForecast({
        ...{ snapshot: snap, level: "novice" as const },
        exerciseId: "x",
        at: day(56),
        now: day(28),
      }),
    ).toBeNull();
  });

  it("shows a phase's lift against its forecast, a fixed block's against its stored goal", () => {
    const snap = snapshot(history(0, 28));
    const stored = { baselineE1rm: 280, goalE1rm: 310 };
    const goal = blockLiftGoal({
      block: phase,
      stored,
      snapshot: snap,
      exerciseId: SQUAT,
      forecastAt: day(35),
      now: day(28),
    });
    expect(goal).toMatchObject({ baselineE1rm: 280, forecast: true, goalDate: day(35) });
    expect(goal.goalE1rm).not.toBe(310);

    const fixed = { ...phase, rolling: false, weeks: 8, endsAt: day(56) };
    expect(
      blockLiftGoal({
        block: fixed,
        stored,
        snapshot: snap,
        exerciseId: SQUAT,
        forecastAt: day(35),
        now: day(28),
      }),
    ).toEqual({ ...stored, goalDate: day(56), forecast: false });

    // No history yet: the forecast runs from the stored baseline.
    const fresh = blockLiftGoal({
      block: phase,
      stored: { baselineE1rm: 200, goalE1rm: null },
      snapshot: snapshot([]),
      exerciseId: SQUAT,
      forecastAt: day(35),
      now: day(0),
    });
    expect(fresh.goalE1rm).toBe(forecastE1rm(200, "intermediate", 5));
  });

  it("judges a phase's lift against the expected rate from its baseline", () => {
    const snap = snapshot(history(0, 56));
    const progress = liftProgress(
      snap,
      SQUAT,
      phase,
      { baselineE1rm: 250, goalE1rm: 999 },
      day(56),
    );
    // 5 lb a week on a ~265 e1RM is well ahead of an intermediate's 0.75%.
    expect(progress.status).toBe("ahead");
    const stalled = liftProgress(snap, SQUAT, phase, { baselineE1rm: 400, goalE1rm: 401 }, day(56));
    expect(stalled.status).toBe("behind");
  });

  it("runs mesocycle mode's weekly plan through a phase's weeks so far", () => {
    const exercises = new Map([[SQUAT, { primaryMuscles: ["quadriceps"], secondaryMuscles: [] }]]);
    const plans = mesocycleVolumePlan({
      history: history(-7, 30),
      exercises,
      block: phase,
      now: day(29),
    });
    expect(plans[0]?.current.week).toBe(5);
  });
});
