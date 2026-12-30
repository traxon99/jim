"use client";

import { ExerciseNameButton } from "@/components/exercises/exercise-name-button";
import { SECTION_LABEL } from "@/components/page-header";
import { db } from "@/lib/db/schema";
import type { ProgramProgressData } from "@/lib/programs/use-program-progress";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";

const COLLAPSED_EXERCISES = 5;

/**
 * Each lift's estimated 1RM from its first workout in the program to its
 * latest (issue #414), with the program's sets and volume in the heading.
 * Nothing shows until a weighted set is logged.
 */
export function ProgramLifts({
  userId,
  data,
}: {
  /** For the exercise card a name opens (issue #796). */
  userId: string;
  data: ProgramProgressData;
}) {
  const settings = useLiveQuery(() => db.settings.get("me"), []) ?? DEFAULT_SETTINGS;
  const [showAll, setShowAll] = useState(false);
  const { progress, names, predictions } = data;
  if (progress.exercises.length === 0) return null;
  const exercises = showAll ? progress.exercises : progress.exercises.slice(0, COLLAPSED_EXERCISES);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <h2 className={SECTION_LABEL}>Estimated 1RM</h2>
        <p className="min-w-0 truncate text-[13px] text-zinc-500 tabular-nums dark:text-zinc-500">
          {progress.setCount} {progress.setCount === 1 ? "set" : "sets"} ·{" "}
          {Math.round(progress.totalVolume).toLocaleString()} {settings.units}
        </p>
      </div>
      <div className="surface flex flex-col px-4 py-1.5">
        <ul className="flex flex-col divide-y divide-zinc-200/80 dark:divide-zinc-800">
          {exercises.map((exercise) => {
            const change = Math.round(exercise.change);
            const predicted = predictions.get(exercise.exerciseId);
            return (
              <li
                key={exercise.exerciseId}
                className="flex items-center justify-between gap-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    <ExerciseNameButton exerciseId={exercise.exerciseId} userId={userId}>
                      {names.get(exercise.exerciseId) ?? "Exercise"}
                    </ExerciseNameButton>
                  </p>
                  <p className="truncate text-xs text-zinc-500 dark:text-zinc-500">
                    {exercise.sessionCount} {exercise.sessionCount === 1 ? "workout" : "workouts"}
                    {predicted && ` · predicted ${Math.round(predicted.value)} ${settings.units}`}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="tabular-nums">
                    {Math.round(exercise.firstE1rm)} → {Math.round(exercise.latestE1rm)}{" "}
                    {settings.units}
                  </p>
                  {exercise.sessionCount > 1 && (
                    <p
                      className={`text-xs tabular-nums ${
                        change > 0
                          ? "text-emerald-600 dark:text-emerald-500"
                          : change < 0
                            ? "text-red-600 dark:text-red-500"
                            : "text-zinc-500 dark:text-zinc-500"
                      }`}
                    >
                      {change > 0 ? `+${change}` : change === 0 ? "No change" : change}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {progress.exercises.length > COLLAPSED_EXERCISES && (
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            className="min-h-11 self-start text-sm font-semibold"
          >
            {showAll ? "Show fewer" : `Show all ${progress.exercises.length}`}
          </button>
        )}
      </div>
    </section>
  );
}
