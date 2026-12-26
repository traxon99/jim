import { type GarminActivityKind, garminActivityKind } from "./kinds";

// Garmin's push payloads (Health API 1.2.3, Activity API 1.2.4), read into
// Jim's own shapes (issue #966). Everything is untrusted JSON: a field that
// isn't what the spec says becomes null, and an item without its id or date
// is dropped.

type Json = Record<string, unknown>;

/** One moment of an activity: seconds from its start, heart rate, meters so far. */
export type GarminSample = [seconds: number, heartRate: number | null, meters: number | null];

export interface GarminActivityData {
  activityId: string;
  kind: GarminActivityKind;
  startedAt: Date;
  durationSeconds: number;
  averageHeartRate: number | null;
  maxHeartRate: number | null;
  calories: number | null;
  distanceMeters: number | null;
  deviceName: string | null;
  /** Null when this message carried no samples (a summary, not the details). */
  samples: GarminSample[] | null;
}

export const SLEEP_STAGES = ["awake", "rem", "light", "deep"] as const;
export type SleepStage = (typeof SLEEP_STAGES)[number];
/** A stretch of one sleep stage, in Unix seconds. */
export type SleepSpan = [stage: SleepStage, start: number, end: number];

/** What Garmin measured for one of the lifter's days. */
export interface GarminDay {
  /** YYYY-MM-DD, the lifter's own calendar day. */
  day: string;
  sleepSeconds: number | null;
  deepSeconds: number | null;
  lightSeconds: number | null;
  remSeconds: number | null;
  awakeSeconds: number | null;
  sleepSpans: SleepSpan[] | null;
  /** Last night's average HRV, ms. */
  hrv: number | null;
  restingHeartRate: number | null;
  /** The day's highest Body Battery. */
  bodyBattery: number | null;
}

export type GarminDayPatch = { day: string } & Partial<Omit<GarminDay, "day">>;

export interface GarminWeighIn {
  summaryId: string;
  measuredAt: Date;
  kilograms: number;
}

/** Points kept per activity: enough for a chart and per-lift averages, small enough to store. */
export const MAX_SAMPLES = 1200;

function object(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function number(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : null;
  return n !== null && Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function whole(value: unknown, min: number, max: number): number | null {
  const n = number(value, min, max);
  return n === null ? null : Math.round(n);
}

function id(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.length > 0 && value.length <= 100 ? value : null;
}

const DAY = 86_400;
const MIN_TIME = 946_684_800; // 2000-01-01
const MAX_TIME = 4_102_444_800; // 2100-01-01
const heartRate = (value: unknown) => whole(value, 20, 260);
const seconds = (value: unknown) => whole(value, 0, DAY);
const time = (value: unknown) => whole(value, MIN_TIME, MAX_TIME);

function calendarDate(item: Json): string | null {
  const day = item.calendarDate;
  return typeof day === "string" && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)
    ? day
    : null;
}

/** Thins samples to at most MAX_SAMPLES: heart rate averaged, distance the furthest, per slice. */
export function garminSamples(raw: unknown, start: number): GarminSample[] | null {
  if (!Array.isArray(raw)) return null;
  const all: GarminSample[] = [];
  for (const entry of raw) {
    const sample = object(entry);
    const at = sample && time(sample.startTimeInSeconds);
    if (!sample || !at || at < start) continue;
    const bpm = heartRate(sample.heartRate ?? sample.heartrate);
    const meters = number(sample.totalDistanceInMeters, 0, 10_000_000);
    if (bpm !== null || meters !== null) all.push([at - start, bpm, meters]);
  }
  if (all.length === 0) return null;
  all.sort((a, b) => a[0] - b[0]);
  const last = (all.at(-1) as GarminSample)[0];
  const width = Math.max(1, Math.ceil((last + 1) / MAX_SAMPLES));
  const slices = new Map<number, GarminSample[]>();
  for (const sample of all) {
    const slice = Math.floor(sample[0] / width);
    const list = slices.get(slice);
    if (list) list.push(sample);
    else slices.set(slice, [sample]);
  }
  return [...slices.values()].map((slice) => {
    const beats = slice.flatMap(([, bpm]) => (bpm === null ? [] : [bpm]));
    const distances = slice.flatMap(([, , meters]) => (meters === null ? [] : [meters]));
    return [
      (slice.at(-1) as GarminSample)[0],
      beats.length ? Math.round(beats.reduce((a, b) => a + b, 0) / beats.length) : null,
      distances.length ? Math.round(Math.max(...distances) * 10) / 10 : null,
    ];
  });
}

/**
 * One item of `activities`, `activityDetails` or `manuallyUpdatedActivities`.
 * Details nest the summary and add samples. Null for a type Jim ignores.
 */
export function parseGarminActivity(raw: unknown): GarminActivityData | null {
  const item = object(raw);
  if (!item) return null;
  const summary = object(item.summary) ?? item;
  const summaryId = id(item.summaryId);
  const activityId = id(item.activityId) ?? summaryId?.replace(/-detail$/, "") ?? null;
  const start = time(summary.startTimeInSeconds ?? item.startTimeInSeconds);
  const duration = whole(summary.durationInSeconds, 1, 7 * DAY);
  const type = summary.activityType ?? item.activityType;
  const kind = typeof type === "string" ? garminActivityKind(type) : null;
  if (!activityId || !start || !duration || !kind) return null;
  const device = summary.deviceName ?? item.deviceName;
  return {
    activityId,
    kind,
    startedAt: new Date(start * 1000),
    durationSeconds: duration,
    averageHeartRate: heartRate(summary.averageHeartRateInBeatsPerMinute),
    maxHeartRate: heartRate(summary.maxHeartRateInBeatsPerMinute),
    calories: whole(summary.activeKilocalories, 0, 50_000),
    distanceMeters: number(summary.distanceInMeters, 0.1, 10_000_000),
    deviceName: typeof device === "string" && device.trim() ? device.trim().slice(0, 60) : null,
    samples: garminSamples(item.samples, start),
  };
}

/** One item of `sleeps`. */
export function parseGarminSleep(raw: unknown): GarminDayPatch | null {
  const item = object(raw);
  const day = item && calendarDate(item);
  const sleepSeconds = item && seconds(item.durationInSeconds);
  if (!item || !day || !sleepSeconds) return null;
  const map = object(item.sleepLevelsMap);
  const spans: SleepSpan[] = [];
  for (const stage of SLEEP_STAGES) {
    const list = map?.[stage];
    if (!Array.isArray(list)) continue;
    for (const entry of list.slice(0, 200)) {
      const span = object(entry);
      const start = span && time(span.startTimeInSeconds);
      const end = span && time(span.endTimeInSeconds);
      if (start && end && end > start) spans.push([stage, start, end]);
    }
  }
  spans.sort((a, b) => a[1] - b[1]);
  return {
    day,
    sleepSeconds,
    deepSeconds: seconds(item.deepSleepDurationInSeconds),
    lightSeconds: seconds(item.lightSleepDurationInSeconds),
    remSeconds: seconds(item.remSleepInSeconds),
    awakeSeconds: seconds(item.awakeDurationInSeconds),
    sleepSpans: spans.length ? spans : null,
  };
}

/** One item of `hrv`. */
export function parseGarminHrv(raw: unknown): GarminDayPatch | null {
  const item = object(raw);
  const day = item && calendarDate(item);
  const hrv = item && whole(item.lastNightAvg, 1, 400);
  return day && hrv ? { day, hrv } : null;
}

/** One item of `dailies`; only the resting heart rate is kept. */
export function parseGarminDaily(raw: unknown): GarminDayPatch | null {
  const item = object(raw);
  const day = item && calendarDate(item);
  const restingHeartRate = item && heartRate(item.restingHeartRateInBeatsPerMinute);
  return day && restingHeartRate ? { day, restingHeartRate } : null;
}

/** One item of `stressDetails`; only the day's highest Body Battery is kept. */
export function parseGarminStress(raw: unknown): GarminDayPatch | null {
  const item = object(raw);
  const day = item && calendarDate(item);
  const values = item && object(item.timeOffsetBodyBatteryValues);
  if (!day || !values) return null;
  let bodyBattery: number | null = null;
  for (const value of Object.values(values)) {
    const level = whole(value, 1, 100);
    if (level !== null && (bodyBattery === null || level > bodyBattery)) bodyBattery = level;
  }
  return bodyBattery === null ? null : { day, bodyBattery };
}

/** One item of `bodyComps`. */
export function parseGarminWeighIn(raw: unknown): GarminWeighIn | null {
  const item = object(raw);
  const summaryId = item && id(item.summaryId);
  const at = item && time(item.measurementTimeInSeconds);
  const grams = item && number(item.weightInGrams, 20_000, 500_000);
  if (!summaryId || !at || !grams) return null;
  return { summaryId, measuredAt: new Date(at * 1000), kilograms: grams / 1000 };
}
