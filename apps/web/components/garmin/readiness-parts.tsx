"use client";

import { ChevronRight, HeartPulse } from "@/components/icons/solar";
import { IconTile } from "@/components/profile/settings-rows";
import { SkeletonBlock } from "@/components/skeleton";
import { useReadiness } from "@/lib/garmin/use-garmin";
import {
  READINESS_LEARNING_DAYS,
  READINESS_LEVEL_LABELS,
  type Readiness,
  type ReadinessLevel,
  type ReadinessMetric,
  formatSleep,
  garminSource,
} from "@jim/core";
import Link from "next/link";

/** Low is orange and High green, like a PRP call; Normal stays quiet. */
export const LEVEL_TEXT: Record<ReadinessLevel, string> = {
  low: "text-orange-700 dark:text-orange-300",
  normal: "text-foreground",
  high: "text-green-700 dark:text-green-400",
};

const LEVEL_PILL: Record<ReadinessLevel, string> = {
  low: "bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300",
  normal: "bg-zinc-500/12 text-zinc-600 dark:bg-zinc-500/24 dark:text-zinc-300",
  high: "bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400",
};

const PILL =
  "inline-flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-[13px] font-bold tabular-nums";

/** "Low", "Normal", "High", "Day 5 of 14" while learning, or "Not synced". */
export function ReadinessPill({ readiness }: { readiness: Readiness }) {
  if (readiness.status === "ready") {
    return (
      <span className={`${PILL} ${LEVEL_PILL[readiness.level]}`}>
        {READINESS_LEVEL_LABELS[readiness.level]}
      </span>
    );
  }
  return (
    <span className={`${PILL} ${LEVEL_PILL.normal}`}>
      {readiness.status === "learning"
        ? `Day ${readiness.day} of ${READINESS_LEARNING_DAYS}`
        : "Not synced"}
    </span>
  );
}

/** "Sleep 5h 12m · HRV 41": the two numbers people know, for the start sheet. */
function shortMetrics(metrics: readonly ReadinessMetric[]): string[] {
  const value = (key: ReadinessMetric["key"]) => metrics.find((m) => m.key === key)?.value;
  const sleep = value("sleep");
  const hrv = value("hrv");
  return [
    ...(sleep === undefined ? [] : [`Sleep ${formatSleep(sleep)}`]),
    ...(hrv === undefined ? [] : [`HRV ${Math.round(hrv)}`]),
  ];
}

/**
 * Readiness on Lift (issue #966), over today's workout. Not there at all
 * without Garmin, or when it can't be loaded: it never holds up starting.
 */
export function ReadinessRow() {
  const load = useReadiness();
  if (load.status !== "ready") return null;
  const { deviceName, readiness } = load.value;
  return (
    <Link
      href="/readiness"
      data-ripple
      className="surface press flex min-h-[60px] items-center gap-3 px-4 py-3"
    >
      <IconTile icon={HeartPulse} className="bg-indigo-600" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-base leading-tight font-bold tracking-[-0.01em]">Readiness</span>
        <span className="truncate text-sm text-zinc-500 dark:text-zinc-400">
          {garminSource(deviceName)}
        </span>
      </span>
      <ReadinessPill readiness={readiness} />
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
    </Link>
  );
}

/** Readiness over the start sheet's effort pick. */
export function ReadinessReason() {
  const load = useReadiness();
  if (load.status !== "ready" || load.value.readiness.status !== "ready") return null;
  const { deviceName, readiness } = load.value;
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-base leading-tight font-semibold">Readiness</p>
        <p className="text-sm text-zinc-500 tabular-nums dark:text-zinc-400">
          {[garminSource(deviceName), ...shortMetrics(readiness.metrics)].join(" · ")}
        </p>
      </div>
      <ReadinessPill readiness={readiness} />
    </div>
  );
}

export function ReadinessSkeleton() {
  return (
    <div aria-busy="true" className="skeleton-delayed flex flex-col gap-5">
      <p className="sr-only">Loading…</p>
      <SkeletonBlock className="h-80 w-full rounded-card" />
      <SkeletonBlock className="h-44 w-full rounded-card" />
      <SkeletonBlock className="h-44 w-full rounded-card" />
    </div>
  );
}
