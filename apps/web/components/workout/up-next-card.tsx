"use client";

import { DprWorkoutBadge } from "@/components/dpr/dpr-workout-badge";
import { Layers, Moon, Play } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { RoutineIconTile } from "@/components/routines/routine-icon";
import { db } from "@/lib/db/schema";
import { dprCallsForRoutine } from "@/lib/dpr/calls";
import { useDprContext } from "@/lib/dpr/use-dpr-calls";
import { isRestDay, readRestDaySkipped, writeRestDaySkipped } from "@/lib/programs/rest-day";
import { useNextWorkout } from "@/lib/programs/use-next-workout";
import { WEEKDAY_NAMES } from "@/lib/programs/weekdays";
import type { NextWorkout } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import Link from "next/link";
import { useState } from "react";

interface Props {
  starting: boolean;
  /** A one-off leads Lift today (issue #798): show the program's workout as one row. */
  compact?: boolean;
  onStart: (routineId: string, routineName: string) => void;
}

function dayLabel(date: Date): string {
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (date.getTime() === tomorrow.getTime()) return "Tomorrow";
  return WEEKDAY_NAMES[date.getDay()];
}

/** Heading for a workout to do — rest days get their own card instead. */
function heading(next: NextWorkout): string {
  switch (next.reason) {
    case "sequence":
    case "rest":
      return "Up next";
    case "scheduled-today":
      return "Today";
    case "next-scheduled":
      if (!next.doneToday) return "Up next";
      return `Done for today · Next: ${next.date ? dayLabel(next.date) : "Next"}`;
  }
}

/** The active program's suggested workout, with a one-tap start. */
export function UpNextCard({ starting, onStart, compact = false }: Props) {
  const suggestion = useNextWorkout();
  const routineId = suggestion?.routine?.id;
  const routineItems = useLiveQuery(
    async () =>
      routineId
        ? (await db.routineExercises.where("routineId").equals(routineId).toArray()).filter(
            (item) => !item.deletedAt,
          )
        : [],
    [routineId],
  );
  const exerciseCount = routineItems?.length;
  const dprContext = useDprContext();
  // Bumped to re-render after the skip is written; the skip itself lives in
  // localStorage so it holds for the rest of the day on this device.
  const [, setSkipVersion] = useState(0);

  // Without a program there's nothing to suggest; the invite to set one up
  // lives on the Routines tab, not above your routines here (issue #329).
  if (!suggestion) return null;

  const { program, next, routine } = suggestion;

  if (!next || !routine) {
    return (
      <Link
        href={`/routines/programs/${program.id}`}
        data-ripple
        className="rounded-card border border-dashed border-zinc-300 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
      >
        {program.mode === "weekly"
          ? `Pick days for the routines in ${program.name} to see what's scheduled.`
          : `Add routines to ${program.name} to see what's up next.`}
      </Link>
    );
  }

  const resting = isRestDay(next) && !readRestDaySkipped(program.id);
  const setSkipped = (skipped: boolean) => {
    writeRestDaySkipped(program.id, skipped);
    setSkipVersion((version) => version + 1);
  };

  // A rest day is the whole card; the next workout waits behind a skip.
  if (resting) {
    return (
      <section
        aria-label="Rest day"
        data-tint="indigo"
        className="tinted-card surface flex flex-col gap-3 p-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
              {program.name}
            </span>
            <span className="flex items-center gap-2 text-lg font-semibold">
              <Moon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              Rest day
            </span>
            <span className="truncate text-xs text-zinc-500 dark:text-zinc-500">
              Next: {routine.name}
              {next.date && ` · ${dayLabel(next.date)}`}
            </span>
          </div>
          <Link
            href={`/routines/programs/${program.id}`}
            className="flex shrink-0 items-center gap-1 text-sm font-medium underline underline-offset-4"
          >
            <Layers className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Program
          </Link>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Take it easy today. Recovery is part of the program.
        </p>
        <button
          type="button"
          onClick={() => setSkipped(true)}
          className="press min-h-[52px] rounded-control bg-zinc-900/[0.06] px-4 py-3 text-[17px] font-semibold dark:bg-white/10"
        >
          Skip rest day
        </button>
      </section>
    );
  }

  if (compact) {
    return (
      <section aria-label="Suggested workout" className="flex flex-col gap-2">
        <div className="-mb-1 flex items-center justify-between gap-2 px-1">
          <h2 className={SECTION_LABEL}>{heading(next)}</h2>
          <Link
            href={`/routines/programs/${program.id}`}
            className="flex min-h-11 min-w-0 items-center truncate text-[15px] font-medium text-accent"
          >
            {program.name}
          </Link>
        </div>
        <div className="surface flex items-center gap-2 py-2 pr-3 pl-3.5">
          <span className="flex min-h-11 min-w-0 flex-1 items-center gap-2">
            <RoutineIconTile shape={routine.iconShape} color={routine.iconColor} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-base font-semibold tracking-[-0.014em]">
                {routine.name}
              </span>
              {exerciseCount !== undefined && (
                <span className="text-sm text-zinc-500 dark:text-zinc-400">
                  {exerciseCount} exercise{exerciseCount === 1 ? "" : "s"}
                </span>
              )}
            </span>
          </span>
          {dprContext && routineItems && (
            <DprWorkoutBadge
              context={dprContext}
              calls={dprCallsForRoutine(dprContext, routineItems)}
              routineName={routine.name}
            />
          )}
          <button
            type="button"
            onClick={() => onStart(routine.id, routine.name)}
            disabled={starting}
            aria-label={`Start ${routine.name}`}
            className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-900/[0.06] disabled:opacity-50 dark:bg-white/10"
          >
            <Play
              className="ml-0.5 h-3.5 w-3.5"
              fill="currentColor"
              strokeWidth={2}
              aria-hidden="true"
            />
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Suggested workout"
      data-tint={routine.iconColor}
      className="tinted-card surface flex flex-col gap-3 p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-semibold text-zinc-600 dark:text-zinc-300">
            {heading(next)}
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-2.5">
            <RoutineIconTile shape={routine.iconShape} color={routine.iconColor} />
            <span className="truncate text-[28px] leading-[1.08] font-bold tracking-[-0.024em]">
              {routine.name}
            </span>
          </span>
          <span className="mt-1 text-[15px] text-zinc-600 dark:text-zinc-400">
            {program.name}
            {exerciseCount !== undefined &&
              ` · ${exerciseCount} exercise${exerciseCount === 1 ? "" : "s"}`}
          </span>
        </div>
        <Link
          href={`/routines/programs/${program.id}`}
          className="flex shrink-0 items-center gap-1 text-sm font-medium underline underline-offset-4"
        >
          <Layers className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          Program
        </Link>
      </div>
      {dprContext && routineItems && (
        <DprWorkoutBadge
          context={dprContext}
          calls={dprCallsForRoutine(dprContext, routineItems)}
          routineName={routine.name}
        />
      )}
      <button
        type="button"
        onClick={() => onStart(routine.id, routine.name)}
        disabled={starting}
        className="tinted-action press min-h-[52px] rounded-control bg-accent px-4 py-3 text-[17px] font-semibold tracking-[-0.015em] text-accent-foreground disabled:opacity-50"
      >
        {next.reason === "next-scheduled" && next.doneToday
          ? "Start it now"
          : `Start ${routine.name}`}
      </button>
      {isRestDay(next) && (
        <button
          type="button"
          onClick={() => setSkipped(false)}
          className="self-center text-sm font-medium text-zinc-500 underline underline-offset-4 dark:text-zinc-500"
        >
          Rest instead
        </button>
      )}
    </section>
  );
}
