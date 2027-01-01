"use client";

import { ExerciseNameButton } from "@/components/exercises/exercise-name-button";
import { ChevronRight } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { smoothPath } from "@/lib/charts/smooth-path";
import type { DprBlockRow } from "@/lib/db/schema";
import { callCounts, phaseProgress, sparklinePoints } from "@/lib/dpr/overview";
import { type DprDeloadPlan, blockWeekNumber, isRunningPhase } from "@jim/core";
import type { MouseEvent } from "react";
import { CallMark } from "./call-mark";
import { EXPERIENCE_LABELS, PRESET_LABELS, formatDate } from "./labels";
import { type PrpLiftView, targetParts } from "./prp-lift-view";

const RING_RADIUS = 24;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function trim(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * The top of Progression (issue #980): the week, days left as a ring, the
 * stretch as a week strip ending in its deload (a phase) or its last week (a
 * block), and how many lifts got each call today.
 */
export function PrpSummaryCard({
  block,
  effectiveEnd,
  now,
  deload,
  deloadWeek,
  nextDeload,
  views,
}: {
  block: DprBlockRow;
  effectiveEnd: Date;
  now: Date;
  deload: DprDeloadPlan;
  /** This week is a deload week inside the block (issue #915). */
  deloadWeek: boolean;
  /** A phase's next deload week. */
  nextDeload: Date;
  views: readonly PrpLiftView[];
}) {
  const phase = isRunningPhase(block);
  const week = blockWeekNumber(block, now);
  const isDeload = block.status === "deload" || deloadWeek;
  const target = phase ? nextDeload : effectiveEnd;
  const progress = phaseProgress({
    now,
    target,
    block: phase ? null : { weeks: block.weeks, week },
    deload: phase ? deload : null,
  });
  const counts = callCounts(views.flatMap((view) => (view.call ? [view.call.decision.call] : [])));
  const meta = [
    phase ? "Rolling" : `${block.weeks} weeks`,
    PRESET_LABELS[block.aggressiveness],
    EXPERIENCE_LABELS[block.experience],
  ].join(" · ");

  return (
    <section aria-label="This phase" className="surface flex flex-col gap-3.5 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
            {isDeload ? "Deload week" : phase ? `Week ${week}` : `Week ${week} of ${block.weeks}`}
          </h2>
          <p className="truncate text-sm text-zinc-500 dark:text-zinc-400">{meta}</p>
        </div>
        <div
          role="img"
          aria-label={`${progress.daysLeft} days to ${phase ? "deload" : "the end"}`}
          className="relative grid h-14 w-14 shrink-0 place-items-center"
        >
          <svg
            viewBox="0 0 56 56"
            className="absolute inset-0 h-14 w-14 -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="28"
              cy="28"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="5"
              className="stroke-zinc-900/[0.08] dark:stroke-white/[0.14]"
            />
            <circle
              cx="28"
              cy="28"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={`${progress.fraction * RING_LENGTH} ${RING_LENGTH}`}
              className="stroke-accent"
            />
          </svg>
          <span className="flex flex-col items-center leading-none" aria-hidden="true">
            <span className="text-[15px] font-bold tabular-nums">{progress.daysLeft}</span>
            <span className="mt-0.5 text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
              days
            </span>
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex gap-1" aria-hidden="true">
          {Array.from({ length: progress.weeks }, (_, i) => {
            const last = i === progress.weeks - 1;
            const outline = progress.endsInDeload && last;
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: one fixed segment per week
                key={i}
                className={`h-1.5 flex-1 rounded-full ${
                  outline
                    ? "ring-[1.5px] ring-zinc-300 ring-inset dark:ring-zinc-600"
                    : i < progress.done
                      ? "bg-accent"
                      : "bg-zinc-900/[0.08] dark:bg-white/[0.14]"
                }`}
              />
            );
          })}
        </div>
        <p className="flex justify-between text-[13px] tabular-nums text-zinc-500 dark:text-zinc-400">
          <span>{formatDate(block.startedAt)}</span>
          <span>{phase ? `Deload ${formatDate(target)}` : `Ends ${formatDate(target)}`}</span>
        </p>
      </div>

      {counts.length > 0 && (
        <dl
          className="grid border-t border-zinc-200/80 pt-3 dark:border-zinc-800"
          style={{ gridTemplateColumns: `repeat(${counts.length}, minmax(0, 1fr))` }}
        >
          {counts.map(({ call, count }, i) => (
            <div
              key={call}
              className={`flex flex-col-reverse items-center gap-1 ${
                i > 0 ? "border-l border-zinc-200/80 dark:border-zinc-800" : ""
              }`}
            >
              <dt>
                <CallMark call={call} className="text-[13px]" />
              </dt>
              <dd className="text-[22px] leading-none font-bold tracking-[-0.02em] tabular-nums">
                {count}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function Sparkline({ view }: { view: PrpLiftView }) {
  const line = sparklinePoints(view.series, 44, 30);
  if (!line) return <span className="h-[30px] w-11 shrink-0" aria-hidden="true" />;
  // Solid once the lift has an e1RM in this block; dashed while it's only history.
  const solid = view.progress.currentE1rm !== null && view.call?.decision.call !== "insufficient";
  return (
    <svg
      viewBox="0 0 44 30"
      className={`h-[30px] w-11 shrink-0 ${solid ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-400 dark:text-zinc-500"}`}
      aria-hidden="true"
    >
      <path
        d={smoothPath(line.xy)}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={solid ? undefined : "3 3"}
      />
      <circle cx={line.last.x} cy={line.last.y} r="2.6" fill="currentColor" />
    </svg>
  );
}

/**
 * This week's lifts (issue #980), one row each: e1RM trend, today's target
 * and the call. A row opens the lift's own screen.
 */
export function PrpLiftRows({
  views,
  units,
  onOpen,
}: {
  views: readonly PrpLiftView[];
  units: string;
  onOpen: (exerciseId: string, event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <section aria-label="This week's lifts" className="flex flex-col gap-2">
      <h2 className={`${SECTION_LABEL} px-1`}>This week</h2>
      <ul className="surface flex flex-col overflow-hidden px-0! py-1!">
        {views.map((view, i) => {
          const target = targetParts(view.call);
          return (
            <li key={view.lift.id}>
              <a
                href={`/progression?lift=${encodeURIComponent(view.lift.exerciseId)}`}
                onClick={(event) => onOpen(view.lift.exerciseId, event)}
                data-ripple
                className="flex min-h-[66px] items-center gap-2.5 px-4"
              >
                <Sparkline view={view} />
                <span
                  className={`flex min-h-[66px] min-w-0 flex-1 items-center gap-2.5 ${
                    i > 0 ? "border-t border-zinc-200/80 dark:border-zinc-800" : ""
                  }`}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-base font-semibold">{view.name}</span>
                    {target && (
                      <span className="truncate text-[13.5px] text-zinc-500 tabular-nums dark:text-zinc-400">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {trim(target.weight)} {units}
                        </span>
                        {target.reps !== null && ` × ${target.reps}`}
                        {target.rpe !== null && ` · RPE ${trim(target.rpe)}`}
                      </span>
                    )}
                  </span>
                  {view.call && <CallMark call={view.call.decision.call} className="text-[13px]" />}
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-600"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Each lift's e1RM against its goal or forecast (issue #980). A lift with no
 * e1RM in the block yet shows its predicted 1RM as a dashed bar.
 */
export function PrpForecastCard({
  views,
  units,
  endsAt,
  forecast,
}: {
  views: readonly PrpLiftView[];
  units: string;
  /** The goal date: a phase's next deload or the block's end. */
  endsAt: Date;
  forecast: boolean;
}) {
  const rows = views.flatMap((view) => {
    const goal = view.goal.goalE1rm;
    const now = view.progress.currentE1rm ?? view.prediction?.value ?? null;
    if (goal === null || now === null || goal <= 0) return [];
    return [{ view, goal, now, estimated: view.progress.currentE1rm === null }];
  });
  if (rows.length === 0) return null;
  return (
    <section aria-label={forecast ? "Forecast" : "Goal"} className="flex flex-col gap-2">
      <h2 className={`${SECTION_LABEL} flex items-baseline justify-between px-1`}>
        {forecast ? "Forecast" : "Goal"}
        <span className="font-medium tracking-normal normal-case">by {formatDate(endsAt)}</span>
      </h2>
      <ul className="surface flex flex-col gap-3 p-4">
        {rows.map(({ view, goal, now, estimated }) => (
          <li key={view.lift.id} className="flex flex-col gap-1.5">
            <span className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-semibold">
                <ExerciseNameButton exerciseId={view.lift.exerciseId} userId={view.lift.userId}>
                  {view.name}
                </ExerciseNameButton>
              </span>
              <span className="shrink-0 text-zinc-500 tabular-nums dark:text-zinc-400">
                {Math.round(now)} → {Math.round(goal)} {units}
              </span>
            </span>
            <span className="relative h-2 overflow-hidden rounded-full bg-zinc-900/[0.08] dark:bg-white/[0.14]">
              <span
                className={`absolute inset-y-0 left-0 rounded-full ${
                  estimated
                    ? "bg-[repeating-linear-gradient(90deg,var(--color-zinc-400)_0_5px,transparent_5px_8px)]"
                    : "bg-accent"
                }`}
                style={{ width: `${Math.min(100, Math.round((now / goal) * 100))}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
