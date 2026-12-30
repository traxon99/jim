"use client";

import { Play, SkipForward, Square, Trash2, X } from "@/components/icons/solar";
import type { SetTimer } from "@/lib/sessions/use-set-timer";
import { SET_READY_SECONDS, type Tempo, type TempoCuePhase, tempoPositionAt } from "@jim/core";
import { useRef } from "react";
import { formatClock } from "./rest-timer-bar";
import { timerBarClass, timerBarStyle, usePublishFloatingTimerHeight } from "./timer-bar-chrome";

const LABEL_CLASS = "text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-500";

const PHASE_LABELS: Record<TempoCuePhase, string> = {
  down: "Down",
  pause: "Pause",
  up: "Up",
  between: "Reset",
};
const PHASE_CLASSES: Record<TempoCuePhase, string> = {
  down: "text-blue-600 dark:text-blue-400",
  pause: "text-zinc-500 dark:text-zinc-400",
  up: "text-green-600 dark:text-green-400",
  between: "text-zinc-500 dark:text-zinc-400",
};

/**
 * The working set timer's bar (issue #634), in the rest timer's spot when no
 * rest is running: Start set, then End set, then the set's time waiting for
 * the ✓ that logs it. Discard sits on the left, never in the spot End set
 * was just tapped in.
 */
export function SetTimerBar({
  timer,
  onStart,
  cueTempo = null,
  cueReps = null,
  aboveTabBar = false,
}: {
  timer: SetTimer;
  /** Start set; with tempo cues it begins the get-ready countdown (issue #846). */
  onStart: () => void;
  /** The tempo being called out, so the bar shows its current phase; null without cues. */
  cueTempo?: Tempo | null;
  /** The reps the cues run for (issue #867): the bar shows the rep, and Working once they're done. */
  cueReps?: number | null;
  /** Stick above the translucent tab bar, which overlays the shell's scroller. */
  aboveTabBar?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  usePublishFloatingTimerHeight(ref, aboveTabBar);
  const style = timerBarStyle(aboveTabBar);
  const barClass = timerBarClass(aboveTabBar);

  if (timer.phase === "idle") {
    return (
      <div ref={ref} style={style} className={barClass}>
        <span className={LABEL_CLASS}>Set timer</span>
        <button
          type="button"
          onClick={onStart}
          aria-label="Start set"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground"
        >
          <Play className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (timer.phase === "ready") {
    // Held for the first second, so a double tap on Start set can't land on
    // Skip or Cancel, which take its spot (#318).
    const justStarted = timer.readyRemaining >= SET_READY_SECONDS;
    return (
      <div ref={ref} style={style} className={barClass}>
        <div className="flex min-w-0 items-baseline gap-2">
          <span className={LABEL_CLASS}>Ready</span>
          <span className="text-2xl font-semibold tabular-nums" aria-live="off">
            {formatClock(timer.readyRemaining)}
          </span>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={timer.clear}
            disabled={justStarted}
            aria-label="Cancel the set timer"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-300 dark:border-zinc-700 disabled:opacity-50"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={timer.skipReady}
            disabled={justStarted}
            aria-label="Skip the countdown and start the tempo"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-300 dark:border-zinc-700 disabled:opacity-50"
          >
            <SkipForward className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  if (timer.phase === "running") {
    const position = cueTempo ? tempoPositionAt(cueTempo, timer.elapsed, cueReps) : null;
    const phase = position?.phase ?? null;
    return (
      <div ref={ref} style={style} className={barClass}>
        <div className="flex min-w-0 items-baseline gap-2">
          {phase ? (
            <span className={`text-2xl font-bold ${PHASE_CLASSES[phase]}`}>
              {PHASE_LABELS[phase]}
            </span>
          ) : (
            <span className={LABEL_CLASS}>Working</span>
          )}
          {position && cueReps !== null && (
            <span className="text-base font-semibold tabular-nums">
              {position.rep}/{cueReps}
            </span>
          )}
          <span
            className={
              phase
                ? "text-base font-medium text-zinc-500 tabular-nums dark:text-zinc-400"
                : "text-2xl font-semibold tabular-nums"
            }
          >
            {formatClock(timer.elapsed)}
          </span>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={timer.clear}
            aria-label="Cancel the set timer"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-300 dark:border-zinc-700"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
          </button>
          {/* Held for the first second, so a double tap on Start set can't end it at 0:00. */}
          <button
            type="button"
            onClick={timer.end}
            disabled={timer.elapsed < 1}
            aria-label="End set"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:opacity-50"
          >
            <Square className="h-4 w-4" fill="currentColor" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={ref} style={style} className={barClass}>
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={timer.clear}
          aria-label="Discard the timed set"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-300 dark:border-zinc-700"
        >
          <Trash2 className="h-5 w-5" aria-hidden="true" />
        </button>
        <span className="text-2xl font-semibold tabular-nums">{formatClock(timer.elapsed)}</span>
      </div>
      <span className="min-w-0 text-right text-sm text-zinc-600 dark:text-zinc-400">
        Log the set with ✓ to save it
      </span>
    </div>
  );
}
