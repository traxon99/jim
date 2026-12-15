"use client";

import { db } from "@/lib/db/schema";
import { dayKeyNoon, trainingStreak, weekSeals, weeklyStreakTarget } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";

export interface WeekSealData {
  seals: ReturnType<typeof weekSeals>;
  /** Consecutive met weeks, as on Profile's streak. */
  streak: number;
}

/**
 * History calendar's weekly streak (issue #950): each week's seal plus the
 * current streak, on the same target and sick-day rule as Profile's streak
 * (`lib/history/achievement-data.ts`), but reading only the programs, so the
 * calendar doesn't wait on the whole achievements pass.
 */
export function useWeekSeals(
  workoutDates: readonly Date[] | undefined,
  sickDays: ReadonlySet<string> | undefined,
  weekStart: number,
  today: Date,
): WeekSealData | undefined {
  const target = useLiveQuery(async () => {
    const programs = await db.programs.toArray();
    const active = programs.find((program) => program.isActive && !program.deletedAt);
    if (!active) return weeklyStreakTarget(null);
    const items = await db.programRoutines.where("programId").equals(active.id).toArray();
    return weeklyStreakTarget({ mode: active.mode, items });
  }, []);

  return useMemo(() => {
    if (!workoutDates || target === undefined) return undefined;
    const sickDates = [...(sickDays ?? [])].map(dayKeyNoon);
    return {
      seals: weekSeals(workoutDates, target, weekStart, today, sickDates),
      streak: trainingStreak(workoutDates, target, weekStart, today, undefined, sickDates).current,
    };
  }, [workoutDates, sickDays, target, weekStart, today]);
}
