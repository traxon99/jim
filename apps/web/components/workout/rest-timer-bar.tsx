"use client";

import { Play, SkipForward } from "@/components/icons/solar";
import { useRef } from "react";
import { timerBarClass, timerBarStyle, usePublishFloatingTimerHeight } from "./timer-bar-chrome";

interface RestTimer {
  active: boolean;
  remaining: number;
  skip: () => void;
  adjust: (deltaSeconds: number) => void;
}

/** How much each −/+ tap takes off or adds (issue #324), as Strong and Hevy do. */
const ADJUST_SECONDS = 15;

export function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function RestTimerBar({
  timer,
  aboveTabBar = false,
  onStartSet,
}: {
  timer: RestTimer;
  /** Stick above the translucent tab bar, which overlays the shell's scroller. */
  aboveTabBar?: boolean;
  /**
   * With the working set timer on (issue #634), Skip becomes Start: it ends
   * the rest and starts timing the set.
   */
  onStartSet?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  usePublishFloatingTimerHeight(ref, aboveTabBar && timer.active);

  if (!timer.active) return null;

  return (
    <div
      ref={ref}
      style={timerBarStyle(aboveTabBar)}
      className={`timer-rise ${timerBarClass(aboveTabBar)}`}
    >
      <div className="flex items-baseline gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
          Resting
        </span>
        <span className="text-2xl font-semibold tabular-nums">{formatClock(timer.remaining)}</span>
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => timer.adjust(-ADJUST_SECONDS)}
          aria-label={`${ADJUST_SECONDS} seconds less rest`}
          className="min-h-11 rounded-lg border border-zinc-300 px-2.5 text-sm font-medium tabular-nums dark:border-zinc-700"
        >
          −{ADJUST_SECONDS}s
        </button>
        <button
          type="button"
          onClick={() => timer.adjust(ADJUST_SECONDS)}
          aria-label={`${ADJUST_SECONDS} seconds more rest`}
          className="min-h-11 rounded-lg border border-zinc-300 px-2.5 text-sm font-medium tabular-nums dark:border-zinc-700"
        >
          +{ADJUST_SECONDS}s
        </button>
        {onStartSet ? (
          <button
            type="button"
            onClick={() => {
              timer.skip();
              onStartSet();
            }}
            aria-label="Skip the rest and start the set"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground"
          >
            <Play className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => timer.skip()}
            aria-label="Skip the rest"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-300 dark:border-zinc-700"
          >
            <SkipForward className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
