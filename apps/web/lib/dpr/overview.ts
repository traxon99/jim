import type { DprCall, DprRotationLift, E1rmPoint } from "@jim/core";
import { rotationHolds } from "@jim/core";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Calls in the order the Progression summary counts them (issue #980). */
const CALL_ORDER: readonly DprCall[] = [
  "increase",
  "hold",
  "deload",
  "reenter",
  "light",
  "insufficient",
];

/** How many lifts got each call this week, in a fixed order, skipping calls nobody got. */
export function callCounts(calls: readonly DprCall[]): { call: DprCall; count: number }[] {
  return CALL_ORDER.map((call) => ({
    call,
    count: calls.filter((c) => c === call).length,
  })).filter((entry) => entry.count > 0);
}

export interface PhaseProgress {
  /** Segments in the strip: a block's weeks, or a phase's weeks up to and including its deload. */
  weeks: number;
  /** Segments filled, this week included. */
  done: number;
  /** The last segment is a deload week (a phase), drawn as an outline. */
  endsInDeload: boolean;
  /** Whole days until the block ends or the deload starts, never below 0. */
  daysLeft: number;
  /** Share of the stretch gone, 0–1, for the ring. */
  fraction: number;
}

/**
 * The summary card's week strip and ring (issue #980). A fixed block runs
 * week 1 to `weeks`; a rolling phase runs from its last deload (or its start)
 * to the next one, `everyWeeks` trained weeks plus the deload week itself.
 */
export function phaseProgress(input: {
  now: Date;
  /** When the stretch ends: the block's effective end, or the phase's next deload. */
  target: Date;
  /** A fixed block's length and this week's number; null for a rolling phase. */
  block: { weeks: number; week: number } | null;
  /** A rolling phase's deload plan; ignored for a block. */
  deload: { everyWeeks: number; weeksSince: number } | null;
}): PhaseProgress {
  const daysLeft = Math.max(0, Math.ceil((input.target.getTime() - input.now.getTime()) / DAY_MS));
  if (input.block) {
    const weeks = Math.max(1, input.block.weeks);
    const done = Math.min(weeks, Math.max(1, input.block.week));
    return {
      weeks,
      done,
      endsInDeload: false,
      daysLeft,
      fraction: clamp01(1 - daysLeft / (weeks * 7)),
    };
  }
  const every = Math.max(1, input.deload?.everyWeeks ?? 4);
  const weeks = every + 1;
  const done = Math.min(every, Math.max(1, (input.deload?.weeksSince ?? 0) + 1));
  return {
    weeks,
    done,
    endsInDeload: true,
    daysLeft,
    fraction: clamp01(1 - daysLeft / (weeks * 7)),
  };
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/**
 * A lift's place in this week's rotation as one word (issue #980): pushed,
 * held, or null when the rotation leaves it alone (no weight yet) or there is
 * no rotation. Every focused lift used to read "Pushed" whatever the rotation
 * did, because the card read the call's `held` flag, which only an UP call sets.
 */
export function rotationWord(
  entry: Pick<DprRotationLift, "pushed" | "reason"> | null | undefined,
): "Pushed" | "Held" | null {
  if (!entry) return null;
  if (entry.pushed) return "Pushed";
  return rotationHolds(entry) ? "Held" : null;
}

/**
 * A row's e1RM sparkline as an SVG polyline in a `width`×`height` box, oldest
 * point on the left. Null with fewer than two points.
 */
export function sparklinePoints(
  series: readonly E1rmPoint[],
  width: number,
  height: number,
  pad = 3,
): { points: string; last: { x: number; y: number } } | null {
  if (series.length < 2) return null;
  const sorted = [...series].sort((a, b) => a.date.getTime() - b.date.getTime());
  const values = sorted.map((p) => p.e1rm);
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const xy = sorted.map((p, i) => ({
    x: round(pad + (i * (width - pad * 2)) / (sorted.length - 1)),
    y: round(height - pad - ((p.e1rm - min) / span) * (height - pad * 2)),
  }));
  const last = xy.at(-1) as { x: number; y: number };
  return { points: xy.map((p) => `${p.x},${p.y}`).join(" "), last };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
