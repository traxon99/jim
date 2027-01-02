import { type DistanceUnit, formatDuration } from "./format";
import {
  type CardioKind,
  METERS_PER_UNIT,
  cardioDistanceUnitLabel,
  cardioDistanceValue,
  cardioMetricLabel,
  cardioMetricValue,
  cardioProfile,
  formatCardioMetric,
} from "./kind";

/** How a finished workout's cardio reads as a whole (issue #1040), derived from its sets. */

export interface CardioWorkoutSet {
  /** As stored, in the user's mi/km; numeric columns sync as strings. */
  distance: number | string | null;
  durationSeconds: number | null;
  splitSeconds?: readonly number[] | null;
  /** Warm-up sets never count, like in every other total. */
  kind?: string;
}

export interface CardioWorkoutGroup {
  kind: CardioKind;
  sets: readonly CardioWorkoutSet[];
}

export interface CardioStat {
  label: string;
  value: string;
  unit?: string;
}

export interface CardioWorkoutSummary {
  /** The sport most of the time went to: the workout's icon and color. */
  kind: CardioKind;
  /** The number the workout leads with: how far, or how many rounds, or how long. */
  hero: CardioStat;
  /** The rest, in order. */
  stats: CardioStat[];
  /** In the user's mi/km. */
  distance: number;
  seconds: number;
}

interface Totals {
  distance: number;
  seconds: number;
  /** Time of the sets that also have a distance, which is what a pace covers. */
  pacedSeconds: number;
  pacedDistance: number;
  sets: number;
}

function workingSets(sets: readonly CardioWorkoutSet[]): CardioWorkoutSet[] {
  return sets.filter((set) => set.kind !== "warmup");
}

function totals(sets: readonly CardioWorkoutSet[]): Totals {
  const sum: Totals = { distance: 0, seconds: 0, pacedSeconds: 0, pacedDistance: 0, sets: 0 };
  for (const set of sets) {
    const distance = Number(set.distance ?? 0) || 0;
    const seconds = set.durationSeconds ?? 0;
    sum.distance += distance;
    sum.seconds += seconds;
    sum.sets += 1;
    if (distance > 0 && seconds > 0) {
      sum.pacedSeconds += seconds;
      sum.pacedDistance += distance;
    }
  }
  return sum;
}

function rounds(count: number): string {
  return count === 1 ? "round" : "rounds";
}

/** Null when no cardio was logged. */
export function summarizeCardioWorkout(
  groups: readonly CardioWorkoutGroup[],
  unit: DistanceUnit,
): CardioWorkoutSummary | null {
  const logged = groups
    .map((group) => ({ kind: group.kind, sets: workingSets(group.sets) }))
    .filter((group) => group.sets.length > 0);
  if (logged.length === 0) return null;
  const byKind = new Map<CardioKind, CardioWorkoutSet[]>();
  for (const group of logged) {
    byKind.set(group.kind, [...(byKind.get(group.kind) ?? []), ...group.sets]);
  }
  const kinds = [...byKind].map(([kind, sets]) => ({ kind, ...totals(sets) }));
  const main = kinds.reduce((best, next) => (next.seconds > best.seconds ? next : best));
  const all = totals(logged.flatMap((group) => group.sets));
  const only = kinds.length === 1 ? main : null;
  const profile = cardioProfile(main.kind);

  const time: CardioStat = { label: "Time", value: formatDuration(all.seconds) };
  // One sport reads in its own unit (a row in meters); a mix reads in mi/km.
  const distanceProfile = only ? profile : cardioProfile("run");
  const distanceValue = cardioDistanceValue(all.distance, unit, distanceProfile);
  const distance: CardioStat | null = distanceValue
    ? {
        label: "Distance",
        value: distanceValue,
        unit: cardioDistanceUnitLabel(distanceProfile, unit),
      }
    : null;
  const metricValue = only
    ? cardioMetricValue(main.pacedSeconds, main.pacedDistance, unit, profile)
    : null;
  const metric: CardioStat | null = metricValue
    ? {
        label: profile.metric === "speed" ? "Avg speed" : "Avg pace",
        value: metricValue,
        unit: cardioMetricLabel(profile, unit),
      }
    : null;
  const bag = kinds.find((kind) => kind.kind === "boxing");
  const bagRounds: CardioStat | null = bag
    ? { label: "Boxing", value: String(bag.sets), unit: rounds(bag.sets) }
    : null;

  const order = [
    distance,
    ...(bagRounds && !distance ? [bagRounds] : []),
    ...(all.seconds > 0 ? [time] : []),
    metric,
    ...(bagRounds && distance ? [bagRounds] : []),
  ].filter((stat) => stat !== null);
  const [hero, ...stats] = order.length > 0 ? order : [time];
  return {
    kind: main.kind,
    hero: hero ?? time,
    stats,
    distance: all.distance,
    seconds: all.seconds,
  };
}

/** "3.11 mi · 27:48 · 8:56 /mi", for a post or shared text. */
export function cardioStatsLine(summary: CardioWorkoutSummary): string {
  return [summary.hero, ...summary.stats]
    .map(({ value, unit }) => (unit ? `${value} ${unit}` : value))
    .join(" · ");
}

/** One exercise's whole workout on a line: "18.6 mi · 1:08:20", "4 rounds · 12:00". */
export function formatCardioTotal(
  sets: readonly CardioWorkoutSet[],
  kind: CardioKind,
  unit: DistanceUnit,
): string {
  const profile = cardioProfile(kind);
  const sum = totals(workingSets(sets));
  const distance = cardioDistanceValue(sum.distance, unit, profile);
  const parts = [
    kind === "boxing" ? `${sum.sets} ${rounds(sum.sets)}` : null,
    distance ? `${distance} ${cardioDistanceUnitLabel(profile, unit)}` : null,
    sum.seconds > 0 ? formatDuration(sum.seconds) : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export interface CardioSplit {
  /** "1", "2", or the leftover bit's distance, "0.4". */
  label: string;
  /** In the sport's own metric: "9:02", "15.2". */
  value: string;
  /** Speed against the fastest split, 0 to 1, for the bar. */
  share: number;
  fastest: boolean;
}

/** Less than this fraction of a mile or km left over isn't worth a row. */
const MIN_LEFTOVER = 0.05;

/**
 * A GPS-tracked set's splits as rows. Empty without splits, or when the set
 * was edited since and they no longer add up to it.
 */
export function cardioSplitRows(
  set: CardioWorkoutSet,
  kind: CardioKind,
  unit: DistanceUnit,
): CardioSplit[] {
  const splits = set.splitSeconds ?? [];
  const distance = Number(set.distance ?? 0) || 0;
  const seconds = set.durationSeconds ?? 0;
  const spent = splits.reduce((sum, split) => sum + split, 0);
  if (splits.length === 0 || splits.some((split) => split <= 0)) return [];
  if (Math.floor(distance + 0.001) !== splits.length || spent > seconds + 1) return [];
  const perMeter = splits.map((split, index) => ({
    label: String(index + 1),
    pace: split / METERS_PER_UNIT[unit],
    full: true,
  }));
  const leftover = distance - splits.length;
  if (leftover >= MIN_LEFTOVER && seconds > spent) {
    perMeter.push({
      label: String(Number(leftover.toFixed(2))),
      pace: (seconds - spent) / (leftover * METERS_PER_UNIT[unit]),
      full: false,
    });
  }
  const best = Math.min(...perMeter.map((split) => split.pace));
  const bestFull = Math.min(...perMeter.filter((split) => split.full).map((split) => split.pace));
  const profile = cardioProfile(kind);
  return perMeter.map((split) => ({
    label: split.label,
    value: formatCardioMetric(split.pace, unit, profile),
    share: best / split.pace,
    fastest: split.full && splits.length > 1 && split.pace === bestFull,
  }));
}
