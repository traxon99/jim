import { describe, expect, it } from "vitest";
import {
  type LiveCardio,
  type LiveFix,
  addLiveFix,
  cardioUsesGps,
  liveElapsedMs,
  livePace,
  liveSplitPace,
  pauseLive,
  resumeLive,
  roundPositionAt,
  roundsTotalSeconds,
  startLiveCardio,
  stopLive,
} from "../live";

const T0 = 1_800_000_000_000;
/** One degree of latitude in the same sphere the code uses. */
const METERS_PER_DEGREE = (6_371_000 * Math.PI) / 180;

function start(overrides: Partial<LiveCardio> = {}): LiveCardio {
  return {
    ...startLiveCardio(
      {
        sessionId: "s",
        sessionExerciseId: "se",
        exerciseId: "e",
        kind: "run",
        full: true,
        unit: "km",
        gps: "on",
        rounds: null,
      },
      T0,
    ),
    ...overrides,
  };
}

/** A position `meters` north of the start, `seconds` in. */
function at(seconds: number, meters: number, accuracy = 5): LiveFix {
  return { at: T0 + seconds * 1000, lat: meters / METERS_PER_DEGREE, lon: 0, accuracy };
}

/** Runs north at a steady speed, a position every 5 seconds. */
function run(live: LiveCardio, from: number, to: number, metersPerSecond: number, offset = 0) {
  let next = live;
  for (let second = from; second <= to; second += 5) {
    next = addLiveFix(next, at(second, offset + (second - from) * metersPerSecond));
  }
  return next;
}

describe("live clock", () => {
  it("counts moving time only, from timestamps", () => {
    const paused = pauseLive(start(), T0 + 60_000);
    expect(liveElapsedMs(paused, T0 + 500_000)).toBe(60_000);
    const resumed = resumeLive(paused, T0 + 500_000);
    expect(liveElapsedMs(resumed, T0 + 530_000)).toBe(90_000);
  });

  it("stays stopped", () => {
    const stopped = stopLive(start(), T0 + 10_000);
    expect(resumeLive(stopped, T0 + 20_000)).toBe(stopped);
    expect(liveElapsedMs(stopped, T0 + 90_000)).toBe(10_000);
  });
});

describe("live distance", () => {
  it("adds up steady running and its pace", () => {
    const live = run(start(), 0, 300, 3);
    expect(live.meters).toBeCloseTo(900, 0);
    expect(livePace(live, 300_000)).toBeCloseTo(1 / 3, 2);
  });

  it("splits each full kilometer at the moment it was crossed", () => {
    // 1 km at 4 m/s, then half at 2.5 m/s.
    const first = run(start(), 0, 250, 4);
    const live = run(first, 255, 455, 2.5, 1000 + 2.5 * 5);
    expect(live.splits).toEqual([250]);
    expect(liveSplitPace(live, 455_000)).toBeCloseTo(1 / 2.5, 2);
  });

  it("catches up every split crossed in one jump after the phone slept", () => {
    const live = addLiveFix(run(start(), 0, 10, 3), at(810, 30 + 800 * 3));
    expect(live.splits).toHaveLength(2);
    expect(live.splits[0]).toBeCloseTo(333, -1);
    expect(live.meters).toBeCloseTo(2430, 0);
  });

  it("ignores standing still, vague positions and impossible jumps", () => {
    let live = addLiveFix(start(), at(0, 0));
    for (let second = 1; second < 60; second++) {
      live = addLiveFix(live, at(second, second % 2 === 0 ? 0 : 2));
    }
    expect(live.meters).toBe(0);
    expect(addLiveFix(live, at(61, 500, 80))).toBe(live);
    const jumped = addLiveFix(live, at(61, 5000));
    expect(jumped.meters).toBe(0);
    // It carries on from where the signal landed.
    expect(addLiveFix(jumped, at(66, 5015)).meters).toBeCloseTo(15, 0);
  });

  it("doesn't count ground covered while paused", () => {
    const paused = pauseLive(run(start(), 0, 60, 3), T0 + 60_000);
    expect(addLiveFix(paused, at(90, 400))).toBe(paused);
    const resumed = run(resumeLive(paused, T0 + 200_000), 200, 220, 3, 1000);
    expect(resumed.meters).toBeCloseTo(240, 0);
  });

  it("shows no pace when standing still or without GPS", () => {
    const live = run(start(), 0, 60, 3);
    expect(livePace(live, 90_000)).toBeNull();
    const indoors = start({ gps: "off" });
    expect(addLiveFix(indoors, at(5, 20))).toBe(indoors);
  });
});

describe("cardioUsesGps", () => {
  it.each([
    ["Running (Outdoor)", "cardio-running-outdoor", true],
    ["Bicycling", "bicycling", true],
    ["Walking", "cardio-walking-outdoor", true],
    ["Trail Running/Walking", "trail-running-walking", true],
    ["Running, Treadmill", "running-treadmill", false],
    ["Bicycling, Stationary", "bicycling-stationary", false],
    ["Recumbent Bike", "recumbent-bike", false],
    ["Assault Bike", "cardio-assault-bike", false],
    ["Incline Walk", "cardio-incline-walk", false],
    ["Prowler Sprint", "prowler-sprint", false],
    ["Rowing, Stationary", "rowing-stationary", false],
    ["Swimming", "cardio-swimming", false],
  ])("%s: %s", (name, slug, expected) => {
    expect(cardioUsesGps({ name, slug })).toBe(expected);
  });
});

describe("roundPositionAt", () => {
  const plan = { count: 3, roundSeconds: 180, restSeconds: 60 };
  it.each([
    [0, { phase: "round", round: 1, remaining: 180, completed: 0 }],
    [46, { phase: "round", round: 1, remaining: 134, completed: 0 }],
    [180, { phase: "rest", round: 2, remaining: 60, completed: 1 }],
    [240, { phase: "round", round: 2, remaining: 180, completed: 1 }],
    [659.5, { phase: "round", round: 3, remaining: 1, completed: 2 }],
    [660, { phase: "done", round: 3, remaining: 0, completed: 3 }],
  ])("at %s s", (seconds, expected) => {
    expect(roundPositionAt(plan, seconds * 1000)).toEqual(expected);
  });

  it("goes straight to the next round without a rest", () => {
    const back = { count: 2, roundSeconds: 60, restSeconds: 0 };
    expect(roundsTotalSeconds(back)).toBe(120);
    expect(roundPositionAt(back, 60_000)).toMatchObject({ phase: "round", round: 2, completed: 1 });
  });
});
