import { describe, expect, it } from "vitest";
import {
  formatCompact,
  formatMinutes,
  periodDelta,
  periodStats,
  volumeBuckets,
  weekActivity,
} from "../stats";

function session(start: string, minutes: number, totalVolume = 1000, prCount = 0) {
  const startedAt = new Date(start);
  return {
    startedAt,
    endedAt: new Date(startedAt.getTime() + minutes * 60_000),
    totalVolume,
    prCount,
  };
}

describe("periodStats", () => {
  // A Thursday afternoon.
  const now = new Date(2026, 8, 24, 15, 0);

  it("totals the last seven days, today included, against the seven before", () => {
    const sessions = [
      session("2026-09-24T09:00", 45, 5000, 2),
      session("2026-09-24T18:00", 15, 1000),
      session("2026-09-18T09:00", 60, 3000, 1),
      // Previous week.
      session("2026-09-17T09:00", 30, 2000),
      // Outside both windows.
      session("2026-09-01T09:00", 30, 2000),
    ];
    const { current, previous } = periodStats(sessions, 7, now);
    expect(current).toEqual({ activeDays: 2, workouts: 3, minutes: 120, volume: 9000, prs: 3 });
    expect(previous).toEqual({ activeDays: 1, workouts: 1, minutes: 30, volume: 2000, prs: 0 });
  });

  it("widens with the range", () => {
    const sessions = [session("2026-09-01T09:00", 30), session("2026-07-01T09:00", 30)];
    expect(periodStats(sessions, 30, now).current.workouts).toBe(1);
    expect(periodStats(sessions, 90, now).current.workouts).toBe(2);
  });
});

describe("weekActivity", () => {
  it("marks trained, today and future days in a Monday-first week", () => {
    const now = new Date(2026, 8, 24, 15, 0);
    const days = weekActivity([new Date(2026, 8, 22, 9), new Date(2026, 8, 24, 9)], 1, now);
    expect(days.map((day) => day.date.getDay())).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(days.map((day) => day.trained)).toEqual([false, true, false, true, false, false, false]);
    expect(days.findIndex((day) => day.isToday)).toBe(3);
    expect(days.filter((day) => day.isFuture)).toHaveLength(3);
  });
});

describe("formatting", () => {
  it("shows minutes and hours", () => {
    expect(formatMinutes(16)).toBe("16m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(125)).toBe("2h 5m");
  });

  it("compacts large volumes", () => {
    expect(formatCompact(9450)).toBe("9,450");
    expect(formatCompact(12_340)).toBe("12.3k");
    expect(formatCompact(2_000_000)).toBe("2M");
  });
});

describe("periodDelta", () => {
  const zero = { activeDays: 0, workouts: 0, minutes: 0, volume: 0, prs: 0 };
  it("says which way a stat moved, and by how much", () => {
    const stats = {
      current: { ...zero, workouts: 3, minutes: 90 },
      previous: { ...zero, workouts: 5, minutes: 30 },
    };
    expect(periodDelta(stats, "workouts", String)).toEqual({ direction: "down", text: "2" });
    expect(periodDelta(stats, "minutes", formatMinutes)).toEqual({ direction: "up", text: "1h" });
    expect(periodDelta(stats, "prs", String)).toBeNull();
  });
});

describe("volumeBuckets", () => {
  const now = new Date(2026, 8, 24, 15, 0);

  it("splits seven days into one bar a day, oldest first, today last", () => {
    const sessions = [
      session("2026-09-24T09:00", 45, 5000),
      session("2026-09-24T18:00", 15, 1000),
      session("2026-09-18T09:00", 60, 3000),
      session("2026-09-17T09:00", 30, 2000),
    ];
    const buckets = volumeBuckets(sessions, 7, now);
    expect(buckets.map((bucket) => bucket.volume)).toEqual([3000, 0, 0, 0, 0, 0, 6000]);
    expect(buckets[0]?.start).toEqual(new Date(2026, 8, 18));
    expect(buckets.map((bucket) => bucket.isCurrent)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it("uses weekly bars for 90 days, the last ending today, ignoring older sessions", () => {
    const sessions = [
      session("2026-09-24T09:00", 30, 1000),
      session("2026-09-18T09:00", 30, 500),
      session("2026-09-17T09:00", 30, 200),
      session("2026-06-01T09:00", 30, 9000),
    ];
    const buckets = volumeBuckets(sessions, 90, now);
    expect(buckets).toHaveLength(13);
    expect(buckets.at(-1)?.start).toEqual(new Date(2026, 8, 18));
    expect(buckets.at(-1)?.volume).toBe(1500);
    expect(buckets.at(-2)?.volume).toBe(200);
    expect(buckets.reduce((sum, bucket) => sum + bucket.volume, 0)).toBe(1700);
  });
});
