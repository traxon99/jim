import { describe, expect, it } from "vitest";
import type { DprSet } from "../decide";
import { type EstimateSession, runE1rmFilter } from "../estimate";
import type { ExperienceLevel } from "../goal";
import { type LiftStallSignal, STALL_TUNING, detectFatigue, detectLiftStall } from "../stall";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const working = (weight: number, reps: number, rpe: number | null): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});
const s3 = (
  n: number,
  weight: number,
  reps: number,
  rpe: number | null,
  extra: Partial<EstimateSession> = {},
): EstimateSession => ({
  date: day(n),
  sets: [working(weight, reps, rpe), working(weight, reps, rpe), working(weight, reps, rpe)],
  ...extra,
});

function signal(
  sessions: EstimateSession[],
  now: number,
  options: { experience?: ExperienceLevel; pushed?: (date: Date) => boolean } = {},
): LiftStallSignal {
  const { steps } = runE1rmFilter(sessions, { now: day(now), experience: options.experience });
  return detectLiftStall(steps, { now: day(now), ...options });
}

/** Weekly sessions from `from`, one per entry: [weight, reps, rpe]. */
const weekly = (from: number, entries: [number, number, number | null][]) =>
  entries.map(([weight, reps, rpe], i) => s3(from + i * 7, weight, reps, rpe));

describe("detectLiftStall (#913)", () => {
  it("leaves a lift gaining at the expected rate alone", () => {
    // Intermediate, +5 lb a week at the same reps and RPE: ~1.8%/week.
    const sessions = weekly(0, [
      [215, 5, 8],
      [220, 5, 8],
      [225, 5, 8],
      [230, 5, 8],
      [235, 5, 8],
      [240, 5, 8],
    ]);
    const result = signal(sessions, 36);
    expect(result.assessed).toBe(true);
    expect(result.stalled).toBe(false);
    expect(result.fatigued).toBe(false);
    expect(result.weeklyRate?.observed).toBeGreaterThan(0.015);
  });

  it("calls a flat e1RM with steady RPE a stall", () => {
    // Twice a week at the same weight, reps and RPE for six weeks, at varying loads.
    const sessions = Array.from({ length: 12 }, (_, i) =>
      i % 2 === 0 ? s3(i * 3.5, 225, 5, 8) : s3(i * 3.5, 215, 7, 8),
    );
    const result = signal(sessions, 40);
    expect(result).toMatchObject({ stalled: true, fatigued: false, reason: "flat" });
    expect(result.exposures).toBeGreaterThanOrEqual(STALL_TUNING.minExposures);
    expect(result.weeklyRate?.expected).toBeCloseTo(0.0075);
  });

  it("calls a falling e1RM a stall that is falling", () => {
    const sessions = weekly(0, [
      [215, 5, 8],
      [220, 5, 8],
      [225, 5, 8],
      [230, 5, 8],
      [225, 5, 8],
      [220, 5, 8],
      [215, 5, 8],
    ]);
    expect(signal(sessions, 43)).toMatchObject({ stalled: true, reason: "falling" });
  });

  it("doesn't call a stall when RPE climbs with the load", () => {
    // e1RM flat while RPE rises two points: not a plateau with steady RPE.
    const sessions = weekly(0, [
      [210, 5, 6],
      [210, 5, 6],
      [220, 5, 7.5],
      [230, 5, 9],
      [230, 5, 9],
    ]);
    const result = signal(sessions, 29);
    expect(result.assessed).toBe(true);
    expect(result.stalled).toBe(false);
    expect(result.fatigued).toBe(false);
  });

  it("judges too short a run as not assessed", () => {
    const sessions = [s3(0, 225, 5, 8), s3(3, 225, 5, 8), s3(6, 225, 5, 8)];
    expect(signal(sessions, 7)).toMatchObject({ assessed: false, stalled: false });
  });

  it("starts over after a layoff and says nothing during one", () => {
    const flat = Array.from({ length: 8 }, (_, i) => s3(i * 7, 225, 5, 8));
    expect(signal(flat, 50).stalled).toBe(true);
    // Five weeks off: nothing to judge yet.
    expect(signal(flat, 49 + 35)).toEqual(expect.objectContaining({ assessed: false }));
    // Back for two sessions after the layoff: too few to judge.
    const back = [...flat, s3(90, 205, 5, 8), s3(97, 205, 5, 8)];
    expect(signal(back, 98)).toMatchObject({ assessed: false, stalled: false });
  });

  it("ignores light days", () => {
    const sessions = [
      ...weekly(0, [
        [215, 5, 8],
        [220, 5, 8],
        [225, 5, 8],
        [230, 5, 8],
      ]),
      s3(25, 150, 5, 5, { intensity: "light" }),
    ];
    expect(signal(sessions, 26).stalled).toBe(false);
  });

  it("expects nothing of weeks the rotation held the lift", () => {
    const flat = Array.from({ length: 6 }, (_, i) => s3(i * 7, 225, 5, 8));
    // Held every week but the first: not enough pushed exposures to judge.
    const heldMostly = signal(flat, 36, { pushed: (date) => date <= day(0) });
    expect(heldMostly).toMatchObject({ assessed: false, stalled: false });
    // Pushed every other week and still flat: a stall, against a lower expected rate.
    const alternate = signal(flat, 36, {
      pushed: (date) => Math.round((date.getTime() - day(0).getTime()) / 86400000 / 7) % 2 === 0,
    });
    expect(alternate.stalled).toBe(true);
    expect(alternate.weeklyRate?.expected).toBeLessThan(0.0075);
  });

  it("calls RPE up a point at a fixed load fatigue, not a stall", () => {
    const sessions = weekly(0, [
      [215, 5, 7],
      [220, 5, 7],
      [225, 5, 7],
      [225, 5, 7.5],
      [225, 5, 8.5],
    ]);
    const result = signal(sessions, 29);
    expect(result).toMatchObject({ fatigued: true, stalled: false, reason: "rpe_drift" });
    expect(result.repsLost).toBe(1.5);
  });

  it("counts fewer reps at the same load and RPE as fatigue too", () => {
    const sessions = [s3(0, 225, 6, 8), s3(4, 225, 5, 8)];
    expect(signal(sessions, 5)).toMatchObject({ fatigued: true, repsLost: 1 });
  });

  it("doesn't read half a point of RPE noise as fatigue", () => {
    const sessions = weekly(0, [
      [225, 5, 8],
      [225, 5, 8.5],
      [225, 5, 8],
    ]);
    expect(signal(sessions, 15)).toMatchObject({ fatigued: false, repsLost: 0 });
  });

  it("only compares the same load, the newest exposures in a row", () => {
    // The load changed last session: nothing to compare at a fixed load.
    const sessions = weekly(0, [
      [225, 5, 7],
      [225, 5, 8.5],
      [230, 5, 8.5],
    ]);
    expect(signal(sessions, 15)).toMatchObject({ fatigued: false, repsLost: null });
  });
});

describe("detectFatigue (#913)", () => {
  const base: LiftStallSignal = {
    stalled: false,
    fatigued: false,
    reason: null,
    assessed: true,
    exposures: 4,
    since: day(0),
    weeklyRate: { observed: 0, expected: 0.0075 },
    repsLost: null,
  };
  const stalled = { ...base, stalled: true, reason: "flat" as const };
  const fatigued = { ...base, fatigued: true, reason: "rpe_drift" as const };

  it("is quiet with one fatigued lift and flags two", () => {
    const one = detectFatigue(
      new Map([
        ["a", fatigued],
        ["b", base],
        ["c", base],
      ]),
    );
    expect(one.fatigue).toMatchObject({ fatigue: false, reason: null, fatiguedLifts: 1 });
    const two = detectFatigue(
      new Map([
        ["a", fatigued],
        ["b", fatigued],
        ["c", base],
      ]),
    );
    expect(two.fatigue).toMatchObject({ fatigue: true, reason: "lifts_fatigued" });
  });

  it("turns several lifts stalling together into fatigue", () => {
    const result = detectFatigue(
      new Map([
        ["a", stalled],
        ["b", stalled],
        ["c", stalled],
        ["d", base],
      ]),
    );
    expect(result.fatigue).toMatchObject({
      fatigue: true,
      reason: "many_stalled",
      fatiguedLifts: 3,
      stalledLifts: 0,
    });
    expect(result.lifts.get("a")).toMatchObject({
      stalled: false,
      fatigued: true,
      reason: "many_stalled",
    });
    expect(result.lifts.get("d")).toEqual(base);
  });

  it("leaves a few stalls among many lifts as stalls", () => {
    const lifts = new Map<string, LiftStallSignal>([
      ["a", stalled],
      ["b", stalled],
      ["c", stalled],
      ...Array.from({ length: 5 }, (_, i) => [`x${i}`, base] as [string, LiftStallSignal]),
    ]);
    const result = detectFatigue(lifts);
    expect(result.fatigue).toMatchObject({ fatigue: false, stalledLifts: 3 });
    expect(result.lifts.get("a")?.stalled).toBe(true);
  });
});
