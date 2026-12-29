"use client";

import { ExerciseNameButton } from "@/components/exercises/exercise-name-button";
import { predictionDetail } from "@/components/history/predicted-one-rep-max-stat";
import { Pin } from "@/components/icons/solar";
import { SECTION_LABEL } from "@/components/page-header";
import { SEGMENTED_TRACK, segmentClass } from "@/components/routines/plan-nav";
import { type DprContext, dprBadge, dprUserSettings, dprWhyLine } from "@/lib/dpr/calls";
import {
  type RotationMode,
  liftRotationState,
  rotationModeOf,
  setRotationMode,
} from "@/lib/dpr/rotation";
import { showsPrpRotation } from "@/lib/settings";
import { liftDecisionLog } from "@jim/core";
import { useState } from "react";
import { CallMark } from "./call-mark";
import { GoalChart } from "./goal-chart";
import { formatDate, formatWeight } from "./labels";
import { PlateauRow } from "./plateau-row";
import type { PrpLiftView } from "./prp-lift-view";
import { targetParts } from "./prp-lift-view";
import { StatusPill } from "./status-pill";

const LOG_LIMIT = 12;

const MODES: { value: RotationMode; label: string }[] = [
  { value: "push", label: "Push" },
  { value: "auto", label: "Auto" },
  { value: "hold", label: "Hold" },
];

function trim(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/**
 * One focused lift's own screen on Progression (issue #980): today's target,
 * last time and the jump, e1RM against the goal, the chart, this week's
 * rotation (Advanced) and the decision log.
 */
export function PrpLiftDetail({ context, view }: { context: DprContext; view: PrpLiftView }) {
  const units = context.settings.units;
  const { call, goal, progress, prediction, lift } = view;
  const target = targetParts(call);
  const decision = call?.decision ?? null;
  const delta =
    decision && decision.weight !== null && decision.previousWeight !== null
      ? decision.weight - decision.previousWeight
      : null;
  const last = decision?.last ?? null;
  const log = liftDecisionLog({
    snapshot: context.snapshot,
    exerciseId: lift.exerciseId,
    equipment: view.exercise?.equipment,
    settings: dprUserSettings(context.settings),
    now: context.now,
  })
    .filter((entry) => entry.sessionDate >= context.block.startedAt)
    .slice(0, LOG_LIMIT);

  return (
    <>
      <h1 className="px-1 text-[26px] leading-tight font-bold tracking-[-0.025em]">
        {view.exercise ? (
          <ExerciseNameButton exerciseId={lift.exerciseId} userId={context.block.userId}>
            {view.name}
          </ExerciseNameButton>
        ) : (
          view.name
        )}
      </h1>

      {decision && (
        <section
          aria-label="Today"
          className="surface flex flex-col items-center gap-1.5 px-4 pt-5 pb-4 text-center"
        >
          <CallMark call={decision.call} className="text-[15px]" />
          {target ? (
            <p className="text-[44px] leading-none font-bold tracking-[-0.035em] tabular-nums">
              {trim(target.weight)}
              <span className="ml-1.5 text-[22px] font-semibold tracking-[-0.01em] text-zinc-500 dark:text-zinc-400">
                {units}
                {target.reps !== null && ` × ${target.reps}`}
              </span>
            </p>
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {dprWhyLine(decision, units)}
            </p>
          )}
          {target?.rpe != null && (
            <p className="text-[15px] font-medium text-zinc-500 dark:text-zinc-400">
              RPE {trim(target.rpe)}
            </p>
          )}
          {last && (
            <p className="mt-2 flex flex-wrap items-center justify-center gap-2 text-sm text-zinc-500 tabular-nums dark:text-zinc-400">
              <span>
                Last {trim(last.weight)} × {last.reps}
                {last.rpe !== null && ` · RPE ${trim(last.rpe)}`}
              </span>
              {delta !== null && delta !== 0 && (
                <span
                  className={`inline-flex h-6 items-center rounded-full px-2.5 text-[13px] font-bold ${dprBadge(decision.call).softClassName} ${dprBadge(decision.call).textClassName}`}
                >
                  {delta > 0 ? "+" : "−"}
                  {trim(Math.abs(delta))} {units}
                </span>
              )}
            </p>
          )}
        </section>
      )}

      <dl className="surface grid grid-cols-3 px-1! py-3!">
        <Stat label="e1RM" value={progress.currentE1rm} units={units} />
        <Stat
          label={goal.forecast ? "Forecast" : "Goal"}
          value={goal.goalE1rm}
          units={units}
          divider
        />
        <Stat
          label="Predicted"
          value={prediction?.value ?? null}
          units={units}
          detail={prediction ? predictionDetail(prediction, units) : undefined}
          divider
        />
      </dl>

      <section aria-label="e1RM" className="surface flex flex-col gap-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">e1RM</h2>
          {progress.status && <StatusPill status={progress.status} />}
        </div>
        <GoalChart
          series={view.series}
          block={{
            startedAt: context.block.startedAt,
            endsAt: goal.goalDate ?? context.block.endsAt,
          }}
          goal={goal}
          units={units}
        />
        {goal.goalDate && (
          <p className="text-right text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
            {formatDate(goal.goalDate)}
          </p>
        )}
      </section>

      <PlateauRow context={context} exerciseId={lift.exerciseId} />

      <RotationControl context={context} exerciseId={lift.exerciseId} />

      {log.length > 0 && (
        <section aria-label="Decision log" className="flex flex-col gap-2">
          <h2 className={`${SECTION_LABEL} px-1`}>Log</h2>
          <ol className="surface flex flex-col overflow-hidden px-0! py-1!">
            {log.map((entry, i) => {
              const { decision: d } = entry;
              const move =
                d.previousWeight !== null && d.weight !== null && d.previousWeight !== d.weight
                  ? `${trim(d.previousWeight)} → ${trim(d.weight)} ${units}`
                  : d.weight !== null
                    ? `${trim(d.weight)} ${units}`
                    : "—";
              return (
                <li
                  key={`${entry.sessionDate.getTime()}-${entry.repRange.low}-${entry.repRange.high}`}
                  className="px-4"
                >
                  <div
                    className={`flex min-h-[58px] items-center gap-3 py-2 ${
                      i > 0 ? "border-t border-zinc-200/80 dark:border-zinc-800" : ""
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[15px] font-semibold tabular-nums">
                        {move}
                      </span>
                      <span className="truncate text-[13px] text-zinc-500 dark:text-zinc-400">
                        {d.reason.replace(/^Hit /, "")}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm text-zinc-500 tabular-nums dark:text-zinc-400">
                      {formatDate(entry.sessionDate)}
                    </span>
                    <CallMark call={d.call} className="text-xs" />
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </>
  );
}

function Stat({
  label,
  value,
  units,
  detail,
  divider = false,
}: {
  label: string;
  value: number | null;
  units: string;
  detail?: string;
  divider?: boolean;
}) {
  return (
    <div
      className={`flex min-w-0 flex-col items-center gap-0.5 px-1 text-center ${
        divider ? "border-l border-zinc-200/80 dark:border-zinc-800" : ""
      }`}
    >
      <dt className="order-2 text-[12.5px] font-medium text-zinc-500 dark:text-zinc-400">
        {label}
      </dt>
      <dd className="text-[21px] leading-tight font-bold tracking-[-0.02em] tabular-nums">
        {value === null ? (
          "—"
        ) : (
          <>
            {Math.round(value)}
            <span className="ml-0.5 text-[13px] font-semibold text-zinc-500 dark:text-zinc-400">
              {units}
            </span>
          </>
        )}
      </dd>
      {detail && (
        <span className="order-3 max-w-full truncate text-[11px] text-zinc-500 dark:text-zinc-400">
          {detail}
        </span>
      )}
    </div>
  );
}

/** Push / Auto / Hold for this week's rotation (Advanced, issue #911), replacing Pin and Skip. */
function RotationControl({ context, exerciseId }: { context: DprContext; exerciseId: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { settings, rotation } = context;
  if (!showsPrpRotation(settings) || !rotation?.rotating) return null;
  const state = liftRotationState(context, settings.dprRotation, exerciseId);
  if (!state || !rotation) return null;
  const mode = rotationModeOf(state);
  const week = rotation.week;

  async function choose(next: RotationMode) {
    if (busy || next === mode) return;
    setBusy(true);
    setError(null);
    try {
      const result = await setRotationMode(settings.dprRotation, exerciseId, next, week);
      if (!result.ok) setError(result.error);
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="This week" className="flex flex-col gap-2">
      <h2 className={`${SECTION_LABEL} px-1`}>This week</h2>
      <fieldset className={SEGMENTED_TRACK}>
        <legend className="sr-only">This week's rotation</legend>
        {MODES.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={mode === option.value}
            disabled={busy}
            onClick={() => void choose(option.value)}
            className={`press gap-1.5 ${segmentClass(mode === option.value)}`}
          >
            {option.value === "push" && (
              <Pin className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            )}
            {option.label}
          </button>
        ))}
      </fieldset>
      {error && <p className="allow-pwa-select text-xs text-red-600 dark:text-red-500">{error}</p>}
    </section>
  );
}
