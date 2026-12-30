"use client";

import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";
import { db } from "@/lib/db/schema";
import { useSessionList } from "@/lib/history/use-session-list";
import {
  type PeriodTotals,
  STAT_RANGES,
  type StatRange,
  type VolumeBucket,
  formatCompact,
  formatMinutes,
  periodDelta,
  periodStats,
  volumeBuckets,
} from "@/lib/home/stats";
import { useToday } from "@/lib/pwa/use-today";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";

type Stats = { current: PeriodTotals; previous: PeriodTotals };
type Delta = ReturnType<typeof periodDelta>;

/**
 * Your training over the last 7, 30 or 90 days against the period before.
 * Reads local history, so it works offline.
 */
export function useTrainingStats(range: StatRange): {
  stats: Stats;
  buckets: VolumeBucket[];
} {
  const entries = useSessionList()?.entries;
  // Not a bare new Date(): the app can resume days later with this still mounted (#523).
  const today = useToday();
  return useMemo(
    () => ({
      stats: periodStats(entries ?? [], range, today),
      buckets: volumeBuckets(entries ?? [], range, today),
    }),
    [entries, range, today],
  );
}

/** 7 / 30 / 90 Days. */
export function RangeControl({
  range,
  onChange,
}: {
  range: StatRange;
  onChange: (range: StatRange) => void;
}) {
  return (
    <div role="tablist" aria-label="Stats range" className={SEGMENTED_TRACK}>
      {STAT_RANGES.map((option) => (
        <button
          key={option}
          type="button"
          role="tab"
          aria-selected={range === option}
          data-ripple
          onClick={() => onChange(option)}
          className={segmentClass(range === option)}
        >
          {option} Days
        </button>
      ))}
    </div>
  );
}

const DELTA_TEXT = {
  up: "text-emerald-600 dark:text-emerald-400",
  down: "text-red-600 dark:text-red-400",
} as const;

function DeltaText({ delta, className = "" }: { delta: Delta; className?: string }) {
  if (!delta) return null;
  return (
    <span
      className={`inline-flex items-center gap-0.5 whitespace-nowrap tabular-nums ${DELTA_TEXT[delta.direction]} ${className}`}
    >
      <span aria-hidden="true" className="text-[0.7em]">
        {delta.direction === "up" ? "▲" : "▼"}
      </span>
      <span className="sr-only">{delta.direction === "up" ? "up" : "down"}</span>
      {delta.text}
    </span>
  );
}

const shortDate = (date: Date) =>
  date.toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** The period's volume, a bar per day (or week), as one row of bars. */
function VolumeBars({ buckets, range }: { buckets: VolumeBucket[]; range: StatRange }) {
  const max = Math.max(...buckets.map((bucket) => bucket.volume), 0);
  const daily = range === 7;
  const first = buckets[0];
  return (
    <div aria-hidden="true" className="flex flex-col gap-1.5 pt-3">
      <div className={`flex h-14 items-end ${daily ? "gap-2" : "gap-[3px]"}`}>
        {buckets.map((bucket) => (
          <div key={bucket.start.getTime()} className="flex min-w-0 flex-1 justify-center">
            <div
              className={`${daily ? "w-[18px] rounded-[6px]" : "w-full rounded-[3px]"} ${
                bucket.volume > 0 ? "bg-accent" : "bg-zinc-900/[0.08] dark:bg-white/[0.12]"
              }`}
              style={{
                height:
                  bucket.volume > 0 && max > 0
                    ? `${Math.max(8, (bucket.volume / max) * 56)}px`
                    : "6px",
              }}
            />
          </div>
        ))}
      </div>
      {daily ? (
        <div className="flex gap-2">
          {buckets.map((bucket) => (
            <span
              key={bucket.start.getTime()}
              className={`flex-1 text-center text-xs ${
                bucket.isCurrent
                  ? "font-bold text-zinc-950 dark:text-zinc-50"
                  : "font-medium text-zinc-500"
              }`}
            >
              {bucket.start.toLocaleDateString(undefined, { weekday: "narrow" })}
            </span>
          ))}
        </div>
      ) : (
        <div className="flex justify-between text-xs font-medium text-zinc-500">
          <span>{first ? shortDate(first.start) : ""}</span>
          <span className="font-bold text-zinc-950 dark:text-zinc-50">Today</span>
        </div>
      )}
    </div>
  );
}

/**
 * Insights' hero card (#982): the period's volume as the big number with its
 * change, a bar per day, then workouts, days, time and PRs in one strip.
 */
export function TrainingStats({
  range,
  stats,
  buckets,
}: {
  range: StatRange;
  stats: Stats;
  buckets: VolumeBucket[];
}) {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const volumeDelta = periodDelta(stats, "volume", formatCompact);
  const strip: { label: string; value: string; delta: Delta }[] = [
    {
      label: "Workouts",
      value: String(stats.current.workouts),
      delta: periodDelta(stats, "workouts", String),
    },
    {
      label: "Days",
      value: String(stats.current.activeDays),
      delta: periodDelta(stats, "activeDays", String),
    },
    {
      label: "Time",
      value: formatMinutes(stats.current.minutes),
      delta: periodDelta(stats, "minutes", formatMinutes),
    },
    { label: "PRs", value: String(stats.current.prs), delta: periodDelta(stats, "prs", String) },
  ];

  return (
    <section aria-label="Your stats" className="surface flex flex-col p-4">
      <span className="text-sm font-medium text-zinc-500">Volume</span>
      <div className="allow-pwa-select flex flex-wrap items-baseline gap-x-2.5">
        <span className="text-[44px] font-bold leading-[1.05] tabular-nums tracking-[-0.035em]">
          {formatCompact(stats.current.volume)}
          <span className="ml-1 text-xl font-semibold tracking-normal">{settings.units}</span>
        </span>
        {volumeDelta && (
          <span
            className={`inline-flex h-6 items-center rounded-full px-2.5 text-[13px] font-bold ${
              volumeDelta.direction === "up"
                ? "bg-emerald-500/15 dark:bg-emerald-500/20"
                : "bg-red-500/15 dark:bg-red-500/20"
            }`}
          >
            <DeltaText delta={volumeDelta} />
          </span>
        )}
      </div>
      <span className="text-[13px] text-zinc-500">vs prior {range} days</span>
      <VolumeBars buckets={buckets} range={range} />
      <div className="mt-3.5 grid grid-cols-4 divide-x divide-zinc-200/80 border-t border-zinc-200/80 pt-3 dark:divide-zinc-800 dark:border-zinc-800">
        {strip.map(({ label, value, delta }) => (
          <div key={label} className="allow-pwa-select flex min-w-0 flex-col items-center">
            <span className="whitespace-nowrap text-[19px] font-bold tabular-nums tracking-[-0.02em]">
              {value}
            </span>
            <span className="text-xs text-zinc-500">{label}</span>
            <DeltaText delta={delta} className="text-[11.5px] font-semibold" />
          </div>
        ))}
      </div>
    </section>
  );
}
