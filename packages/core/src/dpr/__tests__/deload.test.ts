import { describe, expect, it } from "vitest";
import type { DprHistoryEntry } from "../decide";
import { DELOAD_TUNING, type DeloadBlock, blockDeloads, deloadSchedule } from "../deload";
import type { ExperienceLevel } from "../goal";
import { DELOAD_SETS_KEPT, deloadSets } from "../presets";
import type { DprSnapshot } from "../snapshot";

// 2026-01-01 is a Thursday; weeks start Thursday (weekStart 4), so week n starts on day(7n).
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n, 12));
const key = (n: number) => day(n).toISOString().slice(0, 10);
const dayKeyOf = (date: Date) => date.toISOString().slice(0, 10);
const WEEK_START = 4;

function block(weeks: number, experience: ExperienceLevel = "intermediate"): DeloadBlock {
  return { startedAt: day(0), endsAt: day(weeks * 7), status: "active", experience };
}

/** Trained twice every week from day 0 until `until`, minus any skipped weeks. */
function trained(until: number, skipWeeks: number[] = []): string[] {
  const days: string[] = [];
  for (let n = 0; n < until; n++) {
    if (n % 7 !== 0 && n % 7 !== 3) continue;
    if (skipWeeks.includes(Math.floor(n / 7))) continue;
    days.push(key(n));
  }
  return days;
}

function schedule(
  input: Partial<Parameters<typeof deloadSchedule>[0]> & { now: Date; block: DeloadBlock },
) {
  return deloadSchedule({
    trainedDays: trained(200),
    fatigueAt: () => false,
    weekStart: WEEK_START,
    dayKeyOf,
    ...input,
  });
}

describe("deloadSets", () => {
  it("keeps about 60% of the sets, at least one", () => {
    expect(DELOAD_SETS_KEPT).toBe(0.6);
    expect([1, 2, 3, 4, 5, 6].map(deloadSets)).toEqual([1, 1, 2, 2, 3, 4]);
    // Never past PRP's 4-set cap (issue #938).
    expect(deloadSets(10)).toBe(4);
  });
});

describe("deloadSchedule (issue #915)", () => {
  it("schedules a deload after five trained weeks for an intermediate", () => {
    const early = schedule({ block: block(12), now: day(15) });
    expect(early).toMatchObject({ current: null, weeks: [], weeksSince: 2, everyWeeks: 5 });
    expect(early.next).toBe(key(35));

    const plan = schedule({ block: block(12), now: day(37) });
    expect(plan.current).toEqual({ week: key(35), reason: "scheduled" });
    expect(plan.weeksSince).toBe(0);
  });

  it("spaces deloads by level: novice 6, advanced 4", () => {
    expect(DELOAD_TUNING.everyWeeks).toEqual({ novice: 6, intermediate: 5, advanced: 4 });
    expect(schedule({ block: block(12, "novice"), now: day(43) }).current?.week).toBe(key(42));
    expect(schedule({ block: block(12, "advanced"), now: day(29) }).current?.week).toBe(key(28));
  });

  it("repeats after the next run of trained weeks", () => {
    const plan = schedule({ block: block(16), now: day(80) });
    expect(plan.weeks).toEqual([
      { week: key(35), reason: "scheduled" },
      { week: key(77), reason: "scheduled" },
    ]);
  });

  it("doesn't count weeks without training or with a sick day", () => {
    const plan = schedule({
      block: block(12),
      trainedDays: trained(200, [1]),
      sickDays: [key(16)],
      now: day(37),
    });
    expect(plan.current).toBeNull();
    expect(plan.weeks).toEqual([]);
    expect(plan.weeksSince).toBe(3);
  });

  it("calls a deload early on fatigue, from the fourth week", () => {
    const asked: string[] = [];
    const plan = schedule({
      block: block(12),
      fatigueAt: (week, since) => {
        asked.push(week);
        expect(since).toBeNull();
        return true;
      },
      now: day(23),
    });
    expect(asked[0]).toBe(key(21));
    expect(plan.current).toEqual({ week: key(21), reason: "fatigue" });
  });

  it("judges fatigue after the last deload only", () => {
    const sinces: (string | null)[] = [];
    schedule({
      block: block(16),
      fatigueAt: (week, since) => {
        sinces.push(since);
        return week === key(21);
      },
      now: day(60),
    });
    expect(sinces[0]).toBeNull();
    expect(sinces.at(-1)).toBe(key(28));
  });

  it("leaves the block's last weeks to its own deload week", () => {
    const plan = schedule({ block: block(6), now: day(37) });
    expect(plan.current).toBeNull();
    expect(plan.weeks).toEqual([]);
    expect(plan.next).toBeNull();
  });

  it("reports the block's own deload week", () => {
    const ended: DeloadBlock = { ...block(4), status: "deload", endsAt: day(35) };
    const plan = schedule({ block: ended, now: day(30) });
    expect(plan.current).toEqual({ week: key(28), reason: "block_end" });
    expect(plan.next).toBeNull();
  });
});

describe("blockDeloads (issue #915)", () => {
  const entry = (exerciseId: string, n: number, weight: number, rpe: number): DprHistoryEntry => ({
    exerciseId,
    date: day(n),
    repRange: { low: 3, high: 5 },
    sets: [0, 1, 2].map(() => ({ kind: "working" as const, weight, reps: 5, rpe })),
  });

  function snapshot(history: DprHistoryEntry[]): DprSnapshot {
    return {
      history,
      routineRanges: [],
      usageRows: [],
      firstSessionAt: day(0),
      completedSessionCount: history.length,
    };
  }

  const run = (history: DprHistoryEntry[]) =>
    blockDeloads({
      block: block(12),
      liftIds: ["squat", "bench"],
      snapshot: snapshot(history),
      settings: { experience: "intermediate" },
      rotation: null,
      weekStart: WEEK_START,
      dayKeyOf,
      now: day(23),
    });

  it("calls a deload week when two lifts drift up in RPE at the same load", () => {
    const drifting = ["squat", "bench"].flatMap((id) => [
      entry(id, 0, 215, 7),
      entry(id, 7, 225, 7),
      entry(id, 14, 225, 8.5),
    ]);
    expect(run(drifting).current).toEqual({ week: key(21), reason: "fatigue" });
  });

  it("leaves a lifter who is gaining alone", () => {
    const gaining = ["squat", "bench"].flatMap((id) => [
      entry(id, 0, 215, 7),
      entry(id, 7, 220, 7),
      entry(id, 14, 225, 7),
    ]);
    expect(run(gaining).current).toBeNull();
  });
});
