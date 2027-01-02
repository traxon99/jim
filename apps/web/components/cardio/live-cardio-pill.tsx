"use client";

import { CARDIO_SPORT_COLOR, CARDIO_SPORT_ICON } from "@/components/cardio/cardio-sport";
import { Square } from "@/components/icons/solar";
import {
  timerBarClass,
  timerBarStyle,
  usePublishFloatingTimerHeight,
} from "@/components/workout/timer-bar-chrome";
import { useLiveCardio, useLiveElapsed } from "@/lib/cardio/live-store";
import {
  cardioMetricLabel,
  cardioProfile,
  formatCardioMetric,
  formatDuration,
  livePace,
  metersToDistance,
} from "@jim/core";
import { useRef } from "react";

/**
 * A cardio row being timed (issue #1040), in the rest timer's spot so its
 * clock and stop stay in reach while the workout scrolls.
 */
export function LiveCardioPill({
  aboveTabBar = false,
  onStop,
}: {
  aboveTabBar?: boolean;
  onStop: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  usePublishFloatingTimerHeight(ref, aboveTabBar);
  const live = useLiveCardio();
  const elapsedMs = useLiveElapsed(live);
  if (!live) return null;
  const Icon = CARDIO_SPORT_ICON[live.kind];
  const profile = cardioProfile(live.kind);
  const pace = live.gps === "on" ? livePace(live, elapsedMs) : null;
  const detail =
    live.gps === "on"
      ? [
          `${metersToDistance(live.meters, live.unit).toFixed(2)} ${live.unit}`,
          pace == null
            ? null
            : `${formatCardioMetric(pace, live.unit, profile)} ${cardioMetricLabel(profile, live.unit)}`,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  return (
    <div
      ref={ref}
      style={timerBarStyle(aboveTabBar)}
      className={`${timerBarClass(aboveTabBar)} ${CARDIO_SPORT_COLOR[live.kind]}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="-ml-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-(--sport) text-white">
          <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="text-xl font-semibold tabular-nums">
          {formatDuration(Math.floor(elapsedMs / 1000))}
        </span>
        {detail && (
          <span className="min-w-0 truncate text-sm font-medium text-zinc-500 tabular-nums dark:text-zinc-400">
            {detail}
          </span>
        )}
      </div>
      {/* Held for the first second, like the row's own stop (#318). */}
      <button
        type="button"
        onClick={onStop}
        disabled={elapsedMs < 1000}
        aria-label={`Stop ${profile.noun}`}
        className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-(--sport) text-white disabled:opacity-50"
      >
        <Square className="h-4 w-4" fill="currentColor" aria-hidden="true" />
      </button>
    </div>
  );
}
