import { smoothPath } from "@/lib/charts/smooth-path";
import type { GarminSample, LiftBand } from "@jim/core";
import { formatDuration } from "@jim/core";
import type { ReactNode } from "react";

const WIDTH = 329;
const PLOT = WIDTH - 28;
const HEIGHT = 122;

/** Round heart rates across the range, about three of them. */
function ticksFor(low: number, high: number): number[] {
  const step = high - low > 90 ? 40 : high - low > 45 ? 20 : 10;
  const ticks: number[] = [];
  for (let bpm = Math.ceil(low / step) * step; bpm <= high; bpm += step) ticks.push(bpm);
  return ticks;
}

/**
 * An activity's heart rate over time (issue #966). `bands` shade the stretch
 * spent on each lift, numbered like the table under the chart; without them
 * the time runs along the bottom.
 */
export function HeartRateChart({
  samples,
  bands = [],
  numbers,
}: {
  samples: readonly GarminSample[];
  bands?: readonly LiftBand[];
  /** Each band's number in the table, by lift. */
  numbers?: ReadonlyMap<string, number>;
}) {
  const beats = samples.flatMap(([seconds, bpm]) => (bpm === null ? [] : [{ seconds, bpm }]));
  const first = beats[0];
  const last = beats.at(-1);
  if (!first || !last || last.seconds <= first.seconds) return null;
  const all = beats.map((beat) => beat.bpm);
  const low = Math.min(...all) - 4;
  const high = Math.max(...all) + 4;
  const x = (seconds: number) =>
    Math.min(
      PLOT,
      Math.max(0, ((seconds - first.seconds) / (last.seconds - first.seconds)) * PLOT),
    );
  const y = (bpm: number) => HEIGHT - 4 - ((bpm - low) / (high - low)) * (HEIGHT - 8);
  const shown = bands.filter((band) => x(band.to) - x(band.from) > 2);
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT + 20}`}
      className="mt-3.5 w-full"
      role="img"
      aria-label={`Heart rate from ${Math.min(...all)} to ${Math.max(...all)} bpm over ${formatDuration(last.seconds - first.seconds)}`}
    >
      {shown.map((band, index) => {
        const left = x(band.from);
        const width = x(band.to) - left;
        return (
          <g key={`${band.key}-${band.from}`}>
            <rect
              x={left + 1}
              y="0"
              width={Math.max(1, width - 2)}
              height={HEIGHT}
              rx={Math.min(6, width / 2)}
              className={
                index % 2
                  ? "fill-zinc-500/[0.06] dark:fill-zinc-500/[0.12]"
                  : "fill-zinc-500/[0.13] dark:fill-zinc-500/25"
              }
            />
            {width >= 12 && (
              <Label x={left + width / 2} y={HEIGHT + 16} anchor="middle" bold>
                {numbers?.get(band.key)}
              </Label>
            )}
          </g>
        );
      })}
      {ticksFor(low, high).map((bpm) => (
        <g key={bpm}>
          {shown.length === 0 && (
            <line
              x1="0"
              x2={PLOT}
              y1={y(bpm)}
              y2={y(bpm)}
              className="stroke-zinc-200 dark:stroke-zinc-800"
            />
          )}
          <Label x={WIDTH} y={y(bpm) + 4} anchor="end">
            {bpm}
          </Label>
        </g>
      ))}
      <path
        d={smoothPath(beats.map((beat) => [x(beat.seconds), y(beat.bpm)] as const))}
        fill="none"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="stroke-rose-600 dark:stroke-rose-400"
      />
      {shown.length === 0 && (
        <>
          <Label x={0} y={HEIGHT + 16} anchor="start">
            {formatDuration(first.seconds)}
          </Label>
          <Label x={PLOT} y={HEIGHT + 16} anchor="end">
            {formatDuration(last.seconds)}
          </Label>
        </>
      )}
    </svg>
  );
}

function Label({
  x,
  y,
  anchor,
  bold = false,
  children,
}: {
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  bold?: boolean;
  children: ReactNode;
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      className={`fill-zinc-500 text-[11px] tabular-nums dark:fill-zinc-400 ${bold ? "font-bold" : "font-medium"}`}
    >
      {children}
    </text>
  );
}
