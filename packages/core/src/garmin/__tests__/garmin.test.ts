import { describe, expect, it } from "vitest";
import {
  type GarminDay,
  type GarminSample,
  MAX_SAMPLES,
  garminActivityKind,
  garminSource,
  garminSplits,
  heartRateByLift,
  matchWorkout,
  parseGarminActivity,
  parseGarminDaily,
  parseGarminHrv,
  parseGarminSleep,
  parseGarminStress,
  parseGarminWeighIn,
  readinessFor,
  setsLoggedLive,
} from "..";
import { uuidv7 } from "../..";

const START = 1_798_000_000;

describe("activity types", () => {
  it("maps Garmin's names, with and without the V2 suffix", () => {
    expect(garminActivityKind("TREADMILL_RUNNING")).toBe("run");
    expect(garminActivityKind("ROWING_V2")).toBe("row");
    expect(garminActivityKind("STRENGTH_TRAINING")).toBe("strength");
    expect(garminActivityKind("HIIT")).toBe("gym");
    expect(garminActivityKind("SAILING_V2")).toBeNull();
  });
});

describe("source label", () => {
  it("always says Garmin once", () => {
    expect(garminSource("CIRQA")).toBe("Garmin CIRQA");
    expect(garminSource("Garmin fenix 8")).toBe("Garmin fenix 8");
    expect(garminSource("garmin fenix 8")).toBe("Garmin fenix 8");
    expect(garminSource("unknown")).toBe("Garmin");
    expect(garminSource(null)).toBe("Garmin");
  });
});

describe("activity payloads", () => {
  const details = {
    userId: "g1",
    summaryId: "5001968355-detail",
    activityId: 5001968355,
    summary: {
      durationInSeconds: 1789,
      startTimeInSeconds: START,
      activityType: "RUNNING",
      averageHeartRateInBeatsPerMinute: 144,
      maxHeartRateInBeatsPerMinute: 159,
      activeKilocalories: 367,
      deviceName: "Garmin fenix 8",
      distanceInMeters: 4976.83,
    },
    samples: [
      { startTimeInSeconds: START, heartRate: 100, totalDistanceInMeters: 0 },
      { startTimeInSeconds: START + 1, heartrate: 110, totalDistanceInMeters: 2.5 },
      { startTimeInSeconds: START + 2, heartRate: 0 },
    ],
  };

  it("reads details with their nested summary and samples", () => {
    expect(parseGarminActivity(details)).toEqual({
      activityId: "5001968355",
      kind: "run",
      startedAt: new Date(START * 1000),
      durationSeconds: 1789,
      averageHeartRate: 144,
      maxHeartRate: 159,
      calories: 367,
      distanceMeters: 4976.83,
      deviceName: "Garmin fenix 8",
      samples: [
        [0, 100, 0],
        [1, 110, 2.5],
      ],
    });
  });

  it("gives a summary and its details the same id, and a summary no samples", () => {
    const { summary } = details;
    expect(parseGarminActivity({ ...summary, summaryId: "77" })).toMatchObject({
      activityId: "77",
      samples: null,
    });
    expect(parseGarminActivity({ summaryId: "77-detail", summary })?.activityId).toBe("77");
  });

  it("thins a long recording", () => {
    const samples = Array.from({ length: 14_400 }, (_, i) => ({
      startTimeInSeconds: START + i,
      heartRate: 120,
    }));
    const parsed = parseGarminActivity({ ...details, samples });
    expect(parsed?.samples?.length).toBeLessThanOrEqual(MAX_SAMPLES);
    expect(parsed?.samples?.at(-1)).toEqual([14_399, 120, null]);
  });

  it("drops junk", () => {
    for (const bad of [null, 4, [], {}, { summaryId: "1" }]) {
      expect(parseGarminActivity(bad)).toBeNull();
    }
    expect(
      parseGarminActivity({
        ...details,
        summary: { ...details.summary, activityType: "GOLF" },
      }),
    ).toBeNull();
  });
});

describe("health payloads", () => {
  it("reads sleep, HRV, resting heart rate, Body Battery and weight", () => {
    expect(
      parseGarminSleep({
        calendarDate: "2026-12-24",
        durationInSeconds: 18_720,
        deepSleepDurationInSeconds: 2760,
        lightSleepDurationInSeconds: 11_820,
        remSleepInSeconds: 4140,
        awakeDurationInSeconds: 1260,
        sleepLevelsMap: {
          light: [{ startTimeInSeconds: START + 60, endTimeInSeconds: START + 120 }],
          deep: [{ startTimeInSeconds: START, endTimeInSeconds: START + 60 }],
          unmeasurable: [{ startTimeInSeconds: 1, endTimeInSeconds: 2 }],
        },
      }),
    ).toEqual({
      day: "2026-12-24",
      sleepSeconds: 18_720,
      deepSeconds: 2760,
      lightSeconds: 11_820,
      remSeconds: 4140,
      awakeSeconds: 1260,
      sleepSpans: [
        ["deep", START, START + 60],
        ["light", START + 60, START + 120],
      ],
    });
    const calendarDate = "2026-12-24";
    expect(parseGarminHrv({ calendarDate, lastNightAvg: 44 })).toEqual({
      day: calendarDate,
      hrv: 44,
    });
    expect(parseGarminDaily({ calendarDate, restingHeartRateInBeatsPerMinute: 52 })).toEqual({
      day: calendarDate,
      restingHeartRate: 52,
    });
    expect(parseGarminDaily({ calendarDate, steps: 10 })).toBeNull();
    expect(
      parseGarminStress({ calendarDate, timeOffsetBodyBatteryValues: { 0: 55, 180: 81, 360: 40 } }),
    ).toEqual({ day: calendarDate, bodyBattery: 81 });
    expect(
      parseGarminWeighIn({
        summaryId: "w1",
        measurementTimeInSeconds: START,
        weightInGrams: 75_450,
      }),
    ).toEqual({ summaryId: "w1", measuredAt: new Date(START * 1000), kilograms: 75.45 });
  });

  it("needs a real calendar date", () => {
    expect(parseGarminHrv({ calendarDate: "2026-13-40", lastNightAvg: 44 })).toBeNull();
    expect(parseGarminHrv({ lastNightAvg: 44 })).toBeNull();
  });
});

describe("matching a workout", () => {
  const at = (minutes: number) => new Date(START * 1000 + minutes * 60_000);
  const workout = { id: "legs", startedAt: at(0), endedAt: at(60) };
  const activity = (kind: "strength" | "run", from: number, minutes: number) => ({
    kind,
    startedAt: at(from),
    durationSeconds: minutes * 60,
  });

  it("matches a strength recording started late", () => {
    expect(matchWorkout(activity("strength", 20, 35), [workout])).toBe(workout);
  });
  it("leaves one from another time alone", () => {
    expect(matchWorkout(activity("strength", 55, 60), [workout])).toBeNull();
    expect(matchWorkout(activity("strength", 300, 60), [workout])).toBeNull();
  });
  it("keeps a warm-up run inside a lifting workout separate, but matches a logged run", () => {
    expect(matchWorkout(activity("run", 0, 10), [workout])).toBeNull();
    expect(matchWorkout(activity("run", 2, 55), [workout])).toBe(workout);
  });
  it("prefers the workout it shares the most time with", () => {
    const second = { id: "arms", startedAt: at(50), endedAt: at(110) };
    expect(matchWorkout(activity("strength", 45, 60), [workout, second])).toBe(second);
  });
});

describe("heart rate by lift", () => {
  const start = new Date(START * 1000);
  const at = (seconds: number) => new Date(START * 1000 + seconds * 1000);
  const samples: GarminSample[] = Array.from({ length: 40 }, (_, i) => [
    i * 10,
    i < 20 ? 100 : 140,
    null,
  ]);

  it("averages each lift over its own stretches, supersets included", () => {
    const { lifts, bands } = heartRateByLift(samples, start, start, [
      { key: "a", completedAt: at(100) },
      { key: "a", completedAt: at(190) },
      { key: "b", completedAt: at(290) },
      { key: "a", completedAt: at(390) },
    ]);
    expect(bands.map((band) => band.key)).toEqual(["a", "b", "a"]);
    expect(bands[0]).toEqual({ key: "a", from: 0, to: 190 });
    expect(lifts.find((lift) => lift.key === "b")).toEqual({ key: "b", average: 140, max: 140 });
    expect(lifts.find((lift) => lift.key === "a")?.max).toBe(140);
  });

  it("leaves out a lift the band didn't record", () => {
    const { lifts, bands } = heartRateByLift(samples, start, start, [
      { key: "a", completedAt: at(300) },
      { key: "b", completedAt: at(900) },
      { key: "c", completedAt: at(1200) },
    ]);
    expect(lifts.map((lift) => lift.key)).toEqual(["a", "b"]);
    expect(bands.map((band) => band.key)).toEqual(["a", "b"]);
  });
});

describe("splits", () => {
  it("cuts at each unit and keeps the rest", () => {
    const samples: GarminSample[] = Array.from({ length: 26 }, (_, i) => [i * 30, 150, i * 100]);
    const splits = garminSplits(samples, 1000);
    expect(splits.map((s) => s.distance)).toEqual([1, 1, 0.5]);
    expect(splits.map((s) => s.seconds)).toEqual([300, 300, 150]);
    expect(splits[0]?.averageHeartRate).toBe(150);
  });
  it("is empty without distance", () => {
    expect(garminSplits([[0, 100, null]], 1000)).toEqual([]);
  });
});

describe("setsLoggedLive", () => {
  const at = new Date("2026-12-23T19:10:00Z");
  const row = (madeAt: Date, completedAt: Date, supersedesId: string | null = null) => ({
    id: uuidv7(madeAt.getTime()),
    supersedesId,
    completedAt,
  });
  const later = new Date("2026-12-24T09:00:00Z");

  it("keeps sets logged as they were lifted, corrected later or not", () => {
    const logged = row(at, at);
    const corrected = row(later, at, logged.id);
    expect(setsLoggedLive([logged], [logged])).toEqual([logged]);
    expect(setsLoggedLive([corrected], [logged, corrected])).toEqual([corrected]);
  });
  it("leaves out sets added afterwards, and ones moved to another time", () => {
    const added = row(later, at);
    const logged = row(at, at);
    const moved = row(later, new Date("2026-12-22T19:10:00Z"), logged.id);
    expect(setsLoggedLive([added, moved], [added, logged, moved])).toEqual([]);
  });
});

describe("readiness", () => {
  const dayKey = (offset: number) =>
    new Date(Date.UTC(2026, 11, 24 - offset, 12)).toISOString().slice(0, 10);
  const day = (offset: number, values: Partial<GarminDay> = {}): GarminDay => ({
    day: dayKey(offset),
    sleepSeconds: 26_400,
    deepSeconds: null,
    lightSeconds: null,
    remSeconds: null,
    awakeSeconds: null,
    sleepSpans: null,
    hrv: 50,
    restingHeartRate: 52,
    bodyBattery: 78,
    ...values,
  });
  const usual = Array.from({ length: 20 }, (_, i) => day(i + 1));

  it("is low when two markers are off, or one is far off", () => {
    const two = readinessFor([...usual, day(0, { hrv: 46, restingHeartRate: 55 })], dayKey(0));
    expect(two).toMatchObject({ status: "ready", level: "low" });
    const one = readinessFor([...usual, day(0, { sleepSeconds: 18_720 })], dayKey(0));
    expect(one).toMatchObject({ status: "ready", level: "low" });
  });
  it("is normal on a usual day and with one marker slightly off", () => {
    expect(readinessFor([...usual, day(0)], dayKey(0))).toMatchObject({ level: "normal" });
    expect(readinessFor([...usual, day(0, { hrv: 46 })], dayKey(0))).toMatchObject({
      level: "normal",
    });
  });
  it("is high when two markers are better", () => {
    expect(
      readinessFor([...usual, day(0, { hrv: 56, restingHeartRate: 48 })], dayKey(0)),
    ).toMatchObject({ level: "high" });
  });
  it("doesn't let Body Battery decide", () => {
    expect(readinessFor([...usual, day(0, { bodyBattery: 20 })], dayKey(0))).toMatchObject({
      level: "normal",
    });
  });
  it("learns for 14 days first", () => {
    const early = readinessFor([...usual.slice(0, 4), day(0, { hrv: 20 })], dayKey(0));
    expect(early).toMatchObject({ status: "learning", day: 5 });
    expect(readinessFor([...usual.slice(0, 13), day(0)], dayKey(0))).toMatchObject({
      status: "learning",
      day: 14,
    });
    expect(readinessFor([...usual.slice(0, 14), day(0)], dayKey(0))).toMatchObject({
      status: "ready",
    });
  });
  it("ignores days older than the window, and says nothing without today", () => {
    const old = Array.from({ length: 20 }, (_, i) => day(i + 40));
    expect(readinessFor([...old, day(0)], dayKey(0))).toMatchObject({ status: "learning", day: 1 });
    expect(readinessFor(usual, dayKey(0))).toEqual({ status: "none" });
  });
});
