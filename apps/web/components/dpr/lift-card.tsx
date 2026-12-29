"use client";

import { ExerciseNameButton } from "@/components/exercises/exercise-name-button";
import { predictionDetail } from "@/components/history/predicted-one-rep-max-stat";
import type { DprBlockLiftRow } from "@/lib/db/schema";
import {
  type DprContext,
  dprBadge,
  dprCallFor,
  dprLiftGoal,
  dprTargetLine,
  dprUserSettings,
  dprWhyLine,
  formatLogEntry,
} from "@/lib/dpr/calls";
import { rotationWord } from "@/lib/dpr/overview";
import {
  activePlateauStep,
  e1rmSeries,
  exerciseDisplayName,
  liftDecisionLog,
  liftProgress,
  predictedE1rm,
} from "@jim/core";
import { CallMark } from "./call-mark";
import { GoalChart } from "./goal-chart";
import { formatWeight } from "./labels";
import { PlateauRow } from "./plateau-row";
import { StatusPill } from "./status-pill";

const LOG_LIMIT = 12;

/** One focused lift on /progression (issue #214): progress, next call, chart, log. */
export function LiftCard({
  context,
  lift,
  portal = false,
}: {
  context: DprContext;
  lift: DprBlockLiftRow;
  /** On the desktop portal the name links to its exercise page (issue #796). */
  portal?: boolean;
}) {
  const exercise = context.exercises.get(lift.exerciseId);
  const units = context.settings.units;
  const goal = dprLiftGoal(context, lift);
  const progress = liftProgress(
    context.snapshot,
    lift.exerciseId,
    context.block,
    goal,
    context.now,
  );
  // A variant rung (issue #914): the next call is the variant's.
  const rung = activePlateauStep(context.plateau, lift.exerciseId, context.today);
  const call = dprCallFor(
    context,
    rung?.rung === "variant" && rung.variantId ? rung.variantId : lift.exerciseId,
  );
  const series = e1rmSeries(context.snapshot.history, lift.exerciseId).filter(
    (p) => p.date >= new Date(context.block.startedAt.getTime() - 28 * 24 * 60 * 60 * 1000),
  );
  const prediction = predictedE1rm(context.snapshot.history, lift.exerciseId, context.now);
  // The rotation's own pick, not the call's `held` flag, which only an UP call sets (#980).
  const rotation = context.rotation?.rotating
    ? rotationWord(context.rotation.lifts.find((entry) => entry.exerciseId === lift.exerciseId))
    : null;
  const log = liftDecisionLog({
    snapshot: context.snapshot,
    exerciseId: lift.exerciseId,
    equipment: exercise?.equipment,
    settings: dprUserSettings(context.settings),
    now: context.now,
  }).filter((entry) => entry.sessionDate >= context.block.startedAt);

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-base font-semibold">
          {exercise ? (
            <ExerciseNameButton
              exerciseId={lift.exerciseId}
              userId={context.block.userId}
              portal={portal}
            >
              {exerciseDisplayName(exercise)}
            </ExerciseNameButton>
          ) : (
            "Exercise"
          )}
        </h3>
        <div className="flex shrink-0 items-center gap-1.5">
          {rotation && !call?.deloadWeek && (
            <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
              {rotation}
            </span>
          )}
          {progress.status && <StatusPill status={progress.status} />}
        </div>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div>
          <dt className="text-xs text-zinc-500 dark:text-zinc-500">e1RM now</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {formatWeight(progress.currentE1rm, units)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500 dark:text-zinc-500">
            {goal.forecast ? "Forecast" : "Goal"}
          </dt>
          <dd className="text-lg font-semibold tabular-nums">
            {formatWeight(goal.goalE1rm, units)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500 dark:text-zinc-500">Next</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {call && call.decision.weight !== null ? (
              <span className="flex items-center gap-1.5">
                <CallMark call={call.decision.call} className="text-sm" />
                {Math.round(call.decision.weight * 100) / 100}
              </span>
            ) : (
              "?"
            )}
          </dd>
        </div>
      </dl>

      {prediction && (
        <p className="-mt-1 flex min-w-0 items-baseline justify-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-500">
          <span className="shrink-0">Predicted 1RM</span>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatWeight(prediction.value, units)}
          </span>
          <span className="truncate">{predictionDetail(prediction, units)}</span>
        </p>
      )}

      {call && (
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          {dprTargetLine(call, units) && (
            <span className="block font-medium">{dprTargetLine(call, units)}</span>
          )}
          {dprWhyLine(call.decision, units)}
        </p>
      )}

      <PlateauRow context={context} exerciseId={lift.exerciseId} />

      <GoalChart
        series={series}
        block={{
          startedAt: context.block.startedAt,
          endsAt: goal.goalDate ?? context.block.endsAt,
        }}
        goal={goal}
        units={units}
      />

      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">
          Decision log ({log.length})
        </summary>
        {log.length === 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-500">No sessions in this block yet.</p>
        ) : (
          <ol className="flex flex-col gap-1 text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
            {log.slice(0, LOG_LIMIT).map((entry) => (
              <li
                key={`${entry.sessionDate.getTime()}-${entry.repRange.low}-${entry.repRange.high}`}
              >
                {formatLogEntry(entry)}
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}
