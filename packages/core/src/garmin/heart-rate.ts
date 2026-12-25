import type { GarminSample } from "./payload";

export interface LiftHeartRate {
  key: string;
  average: number;
  max: number;
}

/** A stretch of the workout spent on one lift, in seconds from the activity's start. */
export interface LiftBand {
  key: string;
  from: number;
  to: number;
}

/**
 * Splits an activity's heart rate by lift (issue #966). A set's stretch runs
 * from the set before it (or the workout's start) to its own completion, so
 * supersets and lifts returned to later are counted where they were done.
 */
export function heartRateByLift(
  samples: readonly GarminSample[],
  activityStart: Date,
  workoutStart: Date,
  sets: readonly { key: string; completedAt: Date }[],
): { lifts: LiftHeartRate[]; bands: LiftBand[] } {
  const at = (date: Date) => (date.getTime() - activityStart.getTime()) / 1000;
  const ordered = [...sets].sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime());
  const beats = new Map<string, number[]>();
  const bands: LiftBand[] = [];
  let from = at(workoutStart);
  for (const set of ordered) {
    const to = at(set.completedAt);
    const list = beats.get(set.key) ?? [];
    for (const [seconds, bpm] of samples) {
      if (bpm !== null && seconds > from && seconds <= to) list.push(bpm);
    }
    beats.set(set.key, list);
    const last = bands.at(-1);
    if (last?.key === set.key) last.to = to;
    else if (to > from) bands.push({ key: set.key, from, to });
    from = Math.max(from, to);
  }
  const lifts = [...beats].flatMap(([key, list]) =>
    list.length === 0
      ? []
      : [
          {
            key,
            average: Math.round(list.reduce((a, b) => a + b, 0) / list.length),
            max: Math.max(...list),
          },
        ],
  );
  const measured = new Set(lifts.map((lift) => lift.key));
  return { lifts, bands: bands.filter((band) => measured.has(band.key)) };
}

export interface GarminSplit {
  /** Units covered: 1 for a full split, less for the last one. */
  distance: number;
  seconds: number;
  averageHeartRate: number | null;
}

/** Per-mile or per-km splits from the distance samples; empty without them. */
export function garminSplits(
  samples: readonly GarminSample[],
  metersPerSplit: number,
): GarminSplit[] {
  const splits: GarminSplit[] = [];
  let beats: number[] = [];
  let startSeconds = 0;
  let previous = { seconds: 0, meters: 0 };
  const close = (seconds: number, distance: number) => {
    splits.push({
      distance,
      seconds: seconds - startSeconds,
      averageHeartRate: beats.length
        ? Math.round(beats.reduce((a, b) => a + b, 0) / beats.length)
        : null,
    });
    startSeconds = seconds;
    beats = [];
  };
  for (const [seconds, bpm, meters] of samples) {
    if (meters !== null && meters > previous.meters) {
      let target = (splits.length + 1) * metersPerSplit;
      while (meters >= target) {
        const share = (target - previous.meters) / (meters - previous.meters);
        close(previous.seconds + share * (seconds - previous.seconds), 1);
        target += metersPerSplit;
      }
    }
    if (meters !== null) previous = { seconds, meters: Math.max(meters, previous.meters) };
    if (bpm !== null) beats.push(bpm);
  }
  const rest = previous.meters / metersPerSplit - splits.length;
  if (rest >= 0.05) close(previous.seconds, rest);
  return splits;
}

interface SetRowLike {
  id: string;
  supersedesId: string | null;
  completedAt: Date;
}

/** How far a set's id and its completion time can be apart when it was logged as it was lifted. */
const LIVE_MS = 2 * 60_000;

/** When a UUIDv7 was made. */
function createdAtMs(id: string): number {
  return Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
}

/**
 * The sets whose completion time is when they were really lifted (issue
 * #966). One added to a finished workout has a made-up time, so its heart
 * rate would be made up too. Correcting a set's weight later keeps its time:
 * the first row in its chain (ADR-003) is the one that counts.
 */
export function setsLoggedLive<T extends SetRowLike>(
  current: readonly T[],
  rows: readonly SetRowLike[],
): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return current.filter((set) => {
    let first: SetRowLike = set;
    const seen = new Set<string>();
    while (first.supersedesId && !seen.has(first.id)) {
      seen.add(first.id);
      const older = byId.get(first.supersedesId);
      if (!older) break;
      first = older;
    }
    return Math.abs(createdAtMs(first.id) - set.completedAt.getTime()) <= LIVE_MS;
  });
}
