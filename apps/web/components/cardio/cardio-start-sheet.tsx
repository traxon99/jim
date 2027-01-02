"use client";

import { CARDIO_SPORT_COLOR, CardioSportTile } from "@/components/cardio/cardio-sport";
import { FloatingCard } from "@/components/floating-card";
import { CloseButton } from "@/components/icon-button";
import { ChevronDown, House, MapPin, Play } from "@/components/icons/solar";
import { SEGMENTED_TRACK_BASE, segmentClass } from "@/components/routines/plan-nav";
import {
  CARDIO_STARTS,
  type CardioStart,
  DEFAULT_ROUND_PLAN,
  ROUND_COUNTS,
  ROUND_REST_SECONDS,
  ROUND_SECONDS,
  type RoundPlan,
  formatDuration,
} from "@jim/core";
import { useState } from "react";

/** The rounds picked last time, on this phone. */
const PLAN_KEY = "jim:round-plan";

function readPlan(): RoundPlan {
  try {
    const plan = JSON.parse(
      window.localStorage.getItem(PLAN_KEY) ?? "null",
    ) as Partial<RoundPlan> | null;
    const known = (options: readonly number[], value: unknown) =>
      typeof value === "number" && options.includes(value);
    if (
      plan &&
      known(ROUND_COUNTS, plan.count) &&
      known(ROUND_SECONDS, plan.roundSeconds) &&
      known(ROUND_REST_SECONDS, plan.restSeconds)
    ) {
      return plan as RoundPlan;
    }
  } catch {
    // Unreadable: the usual three rounds.
  }
  return DEFAULT_ROUND_PLAN;
}

function PlanField({
  label,
  value,
  options,
  format = String,
  onChange,
}: {
  label: string;
  value: number;
  options: readonly number[];
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="surface relative flex min-w-0 flex-1 items-center justify-between gap-1 px-3 [--surface-radius:var(--radius-seg)]">
      <span className="flex min-w-0 flex-col">
        <span className="text-xs text-zinc-500 dark:text-zinc-400">{label}</span>
        <span className="text-[17px] leading-tight font-semibold tabular-nums">
          {format(value)}
        </span>
      </span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="absolute inset-0 min-w-0 cursor-pointer opacity-0"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {format(option)}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface CardioStartChoice {
  sport: CardioStart;
  indoors: boolean;
  rounds: RoundPlan | null;
}

/** Lift's Cardio tile (issue #1040): a sport, where, and Start. */
export function CardioStartSheet({
  starting,
  error,
  onStart,
  onClose,
}: {
  starting: boolean;
  error: string | null;
  onStart: (choice: CardioStartChoice) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState(CARDIO_STARTS[0]?.kind);
  const [indoors, setIndoors] = useState(false);
  const [plan, setPlan] = useState(readPlan);
  const sport = CARDIO_STARTS.find((start) => start.kind === kind) ?? CARDIO_STARTS[0];
  if (!sport) return null;
  const inRounds = sport.kind === "boxing";

  function start(picked: CardioStart) {
    if (inRounds) {
      try {
        window.localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
      } catch {
        // Private mode etc.: it just isn't remembered.
      }
    }
    onStart({
      sport: picked,
      indoors: indoors && picked.indoor !== undefined,
      rounds: inRounds ? plan : null,
    });
  }

  return (
    <FloatingCard labelledBy="cardio-start-title" onClose={onClose} anchor="bottom" grouped>
      {(requestClose) => (
        <div className="flex touch-none flex-col gap-3.5 p-4">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 id="cardio-start-title" className="text-2xl font-bold tracking-[-0.025em]">
              Cardio
            </h2>
            <CloseButton onClick={requestClose} />
          </div>
          <fieldset className="grid grid-cols-4 gap-2">
            <legend className="sr-only">Sport</legend>
            {CARDIO_STARTS.map((option) => {
              const active = option.kind === sport.kind;
              return (
                <button
                  key={option.kind}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKind(option.kind)}
                  className={`surface press flex min-h-[84px] min-w-0 flex-col items-center justify-center gap-1.5 [--surface-radius:var(--radius-tile)] ${CARDIO_SPORT_COLOR[option.kind]} ${
                    active ? "ring-2 ring-(--sport) ring-inset" : ""
                  }`}
                >
                  <CardioSportTile kind={option.kind} />
                  <span className="text-[13px] font-semibold">{option.label}</span>
                </button>
              );
            })}
          </fieldset>
          {/* One height for every sport, so the sheet doesn't move as they're picked. */}
          <div className="flex h-[52px]">
            {inRounds && (
              <div className="flex min-w-0 flex-1 gap-2">
                <PlanField
                  label="Rounds"
                  value={plan.count}
                  options={ROUND_COUNTS}
                  onChange={(count) => setPlan({ ...plan, count })}
                />
                <PlanField
                  label="Round"
                  value={plan.roundSeconds}
                  options={ROUND_SECONDS}
                  format={formatDuration}
                  onChange={(roundSeconds) => setPlan({ ...plan, roundSeconds })}
                />
                <PlanField
                  label="Rest"
                  value={plan.restSeconds}
                  options={ROUND_REST_SECONDS}
                  format={formatDuration}
                  onChange={(restSeconds) => setPlan({ ...plan, restSeconds })}
                />
              </div>
            )}
            {sport.indoor && (
              <fieldset className={`${SEGMENTED_TRACK_BASE} flex-1 grid-cols-2`}>
                <legend className="sr-only">Where</legend>
                <button
                  type="button"
                  aria-pressed={!indoors}
                  onClick={() => setIndoors(false)}
                  className={`gap-1.5 ${segmentClass(!indoors)}`}
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  Outdoor
                </button>
                <button
                  type="button"
                  aria-pressed={indoors}
                  onClick={() => setIndoors(true)}
                  className={`gap-1.5 ${segmentClass(indoors)}`}
                >
                  <House className="h-4 w-4" aria-hidden="true" />
                  {sport.indoor.label}
                </button>
              </fieldset>
            )}
          </div>
          {error && (
            <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-500">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={() => start(sport)}
            disabled={starting}
            className="press flex min-h-14 items-center justify-center gap-2 rounded-full bg-accent px-4 text-[17px] font-semibold text-accent-foreground disabled:opacity-50"
          >
            <Play className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true" />
            Start {sport.name.toLowerCase()}
          </button>
        </div>
      )}
    </FloatingCard>
  );
}
