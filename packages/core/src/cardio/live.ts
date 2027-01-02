import type { DistanceUnit } from "./format";
import { type CardioKind, METERS_PER_UNIT, cardioKindOf } from "./kind";

/**
 * Live cardio (issue #1040): a run, ride or bag session timed as it happens.
 * Everything here is a pure step over absolute timestamps, never a count, so
 * a phone that slept or reloaded mid-run still reads the right time. The app
 * keeps the state on the device only; what's saved is the finished set.
 */

/** One position from the phone. `at` is ms since epoch, `accuracy` in meters. */
export interface LiveFix {
  at: number;
  lat: number;
  lon: number;
  accuracy: number;
}

export interface RoundPlan {
  count: number;
  roundSeconds: number;
  restSeconds: number;
}

export interface LiveCardio {
  sessionId: string;
  sessionExerciseId: string;
  exerciseId: string;
  kind: CardioKind;
  /** The full-screen run started from Cardio, rather than a row in a workout. */
  full: boolean;
  /** The unit distances are stored in, and each split covers one of. */
  unit: DistanceUnit;
  startedAt: number;
  /** Moving time banked before the current stretch, in ms. */
  bankedMs: number;
  /** When the current stretch began; null while paused or stopped. */
  runningSince: number | null;
  /** When it was paused or stopped last. */
  pausedAt: number | null;
  /** Stopped, and waiting for the row to log it. */
  stopped: boolean;
  /** "on" measures distance, "off" has none to measure, "denied" has no permission. */
  gps: "on" | "off" | "denied";
  meters: number;
  /** Whole seconds each full mile or kilometer took. */
  splits: number[];
  /** The last position counted, with the moving time it was at. */
  anchor: (LiveFix & { ms: number }) | null;
  /** Recent progress, for the current pace. */
  recent: { ms: number; meters: number }[];
  /** A distance typed off a machine's display, as typed. */
  typedDistance: string;
  rounds: RoundPlan | null;
}

export function startLiveCardio(
  input: Pick<
    LiveCardio,
    "sessionId" | "sessionExerciseId" | "exerciseId" | "kind" | "full" | "unit" | "gps" | "rounds"
  > & { typedDistance?: string },
  now: number,
): LiveCardio {
  return {
    typedDistance: "",
    ...input,
    startedAt: now,
    bankedMs: 0,
    runningSince: now,
    pausedAt: null,
    stopped: false,
    meters: 0,
    splits: [],
    anchor: null,
    recent: [],
  };
}

/** Moving time so far, in ms: pauses don't count. */
export function liveElapsedMs(live: LiveCardio, now: number): number {
  return live.bankedMs + (live.runningSince == null ? 0 : Math.max(0, now - live.runningSince));
}

export function pauseLive(live: LiveCardio, now: number): LiveCardio {
  if (live.runningSince == null) return live;
  return {
    ...live,
    bankedMs: liveElapsedMs(live, now),
    runningSince: null,
    pausedAt: now,
    // Ground covered while paused doesn't count, so the next position starts fresh.
    anchor: null,
    recent: [],
  };
}

export function resumeLive(live: LiveCardio, now: number): LiveCardio {
  if (live.runningSince != null || live.stopped) return live;
  return { ...live, runningSince: now, pausedAt: null };
}

export function stopLive(live: LiveCardio, now: number): LiveCardio {
  return { ...pauseLive(live, now), stopped: true };
}

const EARTH_METERS = 6_371_000;

/** Straight-line meters between two positions. */
export function metersBetween(
  a: Pick<LiveFix, "lat" | "lon">,
  b: Pick<LiveFix, "lat" | "lon">,
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Positions vaguer than this are noise, as indoors or between tall buildings. */
const MAX_ACCURACY_METERS = 35;
/** Less movement than this is the signal wandering, not the runner. */
const MIN_STEP_METERS = 4;
/** Faster than this (m/s) is a jump in the signal. */
const MAX_SPEED: Partial<Record<CardioKind, number>> = { ride: 30, run: 12, walk: 6 };
const DEFAULT_MAX_SPEED = 12;
/** How much recent moving time the current pace covers. */
const PACE_WINDOW_MS = 40_000;
/** No progress for this long reads as standing still. */
const PACE_STALE_MS = 20_000;
/** Movement needed before a pace means anything. */
const PACE_MIN_METERS = 25;

/**
 * Adds one position. The anchor only moves once the phone has really moved,
 * so standing at a light doesn't add distance, and a jump no one could run
 * restarts from where it landed without counting the gap.
 */
export function addLiveFix(live: LiveCardio, fix: LiveFix): LiveCardio {
  if (live.gps !== "on" || live.runningSince == null || live.stopped) return live;
  if (!(fix.accuracy <= MAX_ACCURACY_METERS) || fix.at < live.runningSince) return live;
  const ms = liveElapsedMs(live, fix.at);
  const anchor = { ...fix, ms };
  const last = live.anchor;
  if (!last) {
    return { ...live, anchor, recent: [...live.recent, { ms, meters: live.meters }] };
  }
  const seconds = (fix.at - last.at) / 1000;
  if (seconds <= 0) return live;
  const step = metersBetween(last, fix);
  if (step / seconds > (MAX_SPEED[live.kind] ?? DEFAULT_MAX_SPEED)) return { ...live, anchor };
  if (step < Math.max(MIN_STEP_METERS, Math.min(fix.accuracy, last.accuracy) / 2)) return live;

  const meters = live.meters + step;
  const perUnit = METERS_PER_UNIT[live.unit];
  const splits = [...live.splits];
  let banked = splits.reduce((sum, split) => sum + split, 0);
  while (meters >= (splits.length + 1) * perUnit) {
    const mark = (splits.length + 1) * perUnit;
    const crossedMs = last.ms + ((mark - live.meters) / step) * (ms - last.ms);
    const split = Math.round(crossedMs / 1000) - banked;
    splits.push(split);
    banked += split;
  }
  return {
    ...live,
    meters,
    splits,
    anchor,
    recent: [...live.recent, { ms, meters }].filter((point) => point.ms >= ms - PACE_WINDOW_MS),
  };
}

/** The current pace in seconds per meter, or null when standing still or just starting. */
export function livePace(live: LiveCardio, elapsedMs: number): number | null {
  const last = live.recent.at(-1);
  const first = live.recent[0];
  if (!last || !first || elapsedMs - last.ms > PACE_STALE_MS) return null;
  const meters = last.meters - first.meters;
  if (meters < PACE_MIN_METERS) return null;
  return (last.ms - first.ms) / 1000 / meters;
}

/** The pace of the mile or kilometer under way, in seconds per meter. */
export function liveSplitPace(live: LiveCardio, elapsedMs: number): number | null {
  const meters = live.meters - live.splits.length * METERS_PER_UNIT[live.unit];
  if (meters < PACE_MIN_METERS * 2) return null;
  const seconds = elapsedMs / 1000 - live.splits.reduce((sum, split) => sum + split, 0);
  return seconds > 0 ? seconds / meters : null;
}

/** Indoor machines and sleds: a phone on the console goes nowhere. */
const INDOORS =
  /\b(treadmill|stationary|recumbent|assault|air bike|echo bike|fan bike|spin|incline|indoor|sled|prowler)\b/;

/** Whether the phone's GPS can measure this exercise's distance. */
export function cardioUsesGps(exercise: { name: string; slug?: string | null }): boolean {
  const text = `${(exercise.slug ?? "").replaceAll("-", " ")} ${exercise.name}`.toLowerCase();
  const kind = cardioKindOf(exercise);
  return (kind === "run" || kind === "walk" || kind === "ride") && !INDOORS.test(text);
}

export const DEFAULT_ROUND_PLAN: RoundPlan = { count: 3, roundSeconds: 180, restSeconds: 60 };
export const ROUND_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const ROUND_SECONDS = [60, 90, 120, 150, 180, 240, 300] as const;
export const ROUND_REST_SECONDS = [0, 15, 30, 45, 60, 90, 120] as const;

export interface RoundPosition {
  phase: "round" | "rest" | "done";
  /** The round under way, or the one the rest leads into. */
  round: number;
  /** Seconds left in this round or rest. */
  remaining: number;
  /** Rounds finished. */
  completed: number;
}

/** Where a rounds session stands after this much moving time. */
export function roundPositionAt(plan: RoundPlan, elapsedMs: number): RoundPosition {
  const { count, roundSeconds, restSeconds } = plan;
  const seconds = Math.max(0, elapsedMs / 1000);
  if (seconds >= roundsTotalSeconds(plan)) {
    return { phase: "done", round: count, remaining: 0, completed: count };
  }
  const cycle = roundSeconds + restSeconds;
  const index = Math.floor(seconds / cycle);
  const into = seconds - index * cycle;
  return into < roundSeconds
    ? {
        phase: "round",
        round: index + 1,
        remaining: Math.ceil(roundSeconds - into),
        completed: index,
      }
    : { phase: "rest", round: index + 2, remaining: Math.ceil(cycle - into), completed: index + 1 };
}

/** The whole session: no rest follows the last round. */
export function roundsTotalSeconds(plan: RoundPlan): number {
  return plan.count * plan.roundSeconds + (plan.count - 1) * plan.restSeconds;
}
