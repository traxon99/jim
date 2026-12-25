import type { GarminDay } from "./payload";

/** Days of nights needed before Jim calls a day low or high. */
export const READINESS_LEARNING_DAYS = 14;
/** How far back "usual" looks. */
export const READINESS_WINDOW_DAYS = 28;

export type ReadinessLevel = "low" | "normal" | "high";
export type ReadinessMetricKey = "sleep" | "hrv" | "restingHeartRate" | "bodyBattery";

export interface ReadinessMetric {
  key: ReadinessMetricKey;
  value: number;
  /** The lifter's own average, or null until there are enough days. */
  usual: number | null;
  /** The usual range, one standard deviation either side. */
  low: number | null;
  high: number | null;
  /** Standard deviations above (+) or below (−) usual, as measured. */
  deviation: number | null;
  /** Off in the direction that means less recovered. */
  worse: boolean;
}

export type Readiness =
  | { status: "none" }
  | { status: "learning"; day: number; metrics: ReadinessMetric[] }
  | { status: "ready"; level: ReadinessLevel; metrics: ReadinessMetric[] };

const METRICS: readonly {
  key: ReadinessMetricKey;
  read: (day: GarminDay) => number | null;
  /** +1 when more is better. */
  better: 1 | -1;
  /** Smallest spread worth reacting to, so a very steady lifter isn't flagged over noise. */
  floor: number;
  /** Body Battery already blends the other three, so counting it would count them twice. */
  scored: boolean;
}[] = [
  { key: "sleep", read: (d) => d.sleepSeconds, better: 1, floor: 1800, scored: true },
  { key: "hrv", read: (d) => d.hrv, better: 1, floor: 3, scored: true },
  { key: "restingHeartRate", read: (d) => d.restingHeartRate, better: -1, floor: 2, scored: true },
  { key: "bodyBattery", read: (d) => d.bodyBattery, better: 1, floor: 6, scored: false },
];

function dayBefore(day: string, count: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - count);
  return date.toISOString().slice(0, 10);
}

/**
 * How recovered the lifter is on `today` (issue #966), against their own last
 * 28 days rather than anyone else's numbers. Low when two of sleep, HRV and
 * resting heart rate are off by a standard deviation, or one is off by two.
 * High when two are better than usual and none is worse. Until there are 14
 * earlier days, only the numbers are shown.
 */
export function readinessFor(days: readonly GarminDay[], today: string): Readiness {
  const current = days.find((day) => day.day === today);
  if (!current || METRICS.every((m) => m.read(current) === null)) return { status: "none" };
  const from = dayBefore(today, READINESS_WINDOW_DAYS);
  const past = days.filter((day) => day.day >= from && day.day < today);
  const nights = past.filter((day) => day.hrv !== null || day.sleepSeconds !== null).length;
  const learned = nights >= READINESS_LEARNING_DAYS;

  let worse = 0;
  let muchWorse = 0;
  let better = 0;
  const metrics: ReadinessMetric[] = [];
  for (const metric of METRICS) {
    const value = metric.read(current);
    if (value === null) continue;
    const values = past.flatMap((day) => metric.read(day) ?? []);
    if (!learned || values.length < READINESS_LEARNING_DAYS / 2) {
      metrics.push({
        key: metric.key,
        value,
        usual: null,
        low: null,
        high: null,
        deviation: null,
        worse: false,
      });
      continue;
    }
    const usual = values.reduce((a, b) => a + b, 0) / values.length;
    const spread = Math.max(
      metric.floor,
      Math.sqrt(values.reduce((sum, v) => sum + (v - usual) ** 2, 0) / values.length),
    );
    const deviation = (value - usual) / spread;
    const signed = deviation * metric.better;
    if (metric.scored) {
      if (signed <= -1) worse += 1;
      if (signed <= -2) muchWorse += 1;
      if (signed >= 1) better += 1;
    }
    metrics.push({
      key: metric.key,
      value,
      usual,
      low: usual - spread,
      high: usual + spread,
      deviation,
      worse: signed <= -1,
    });
  }
  const scored = METRICS.filter((metric) => metric.scored).map((metric) => metric.key);
  if (!learned || !metrics.some((m) => m.usual !== null && scored.includes(m.key))) {
    return { status: "learning", day: Math.min(nights + 1, READINESS_LEARNING_DAYS), metrics };
  }
  const level: ReadinessLevel =
    worse >= 2 || muchWorse >= 1 ? "low" : worse === 0 && better >= 2 ? "high" : "normal";
  return { status: "ready", level, metrics };
}

export const READINESS_LEVEL_LABELS: Record<ReadinessLevel, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
};

export const READINESS_METRIC_LABELS: Record<ReadinessMetricKey, string> = {
  sleep: "Sleep",
  hrv: "HRV",
  restingHeartRate: "Resting heart rate",
  bodyBattery: "Body Battery",
};

/** "5h 12m". */
export function formatSleep(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** "5h 12m", "41 ms", "58 bpm", "46". */
export function formatReadinessValue(key: ReadinessMetricKey, value: number): string {
  if (key === "sleep") return formatSleep(value);
  const rounded = Math.round(value);
  return key === "hrv" ? `${rounded} ms` : key === "bodyBattery" ? `${rounded}` : `${rounded} bpm`;
}
