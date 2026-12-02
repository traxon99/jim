"use client";

import { CallMark } from "@/components/dpr/call-mark";
import { CircleMinus, Pin, Plus } from "@/components/icons/solar";
import type { SettingsRow } from "@/lib/db/schema";
import type { DprContext } from "@/lib/dpr/calls";
import { changeRotation, liftRotationState } from "@/lib/dpr/rotation";
import { showsPrpRotation } from "@/lib/settings";
import {
  DPR_ROTATION_COUNT_MAX,
  exerciseDisplayName,
  parseRotationConfig,
  rotationHolds,
} from "@jim/core";
import Link from "next/link";
import { useState } from "react";

const TOGGLE =
  "press flex min-h-11 flex-1 items-center justify-center rounded-lg border text-sm font-medium";
const TOGGLE_ON = "border-accent bg-accent/10";
const TOGGLE_OFF = "border-zinc-300 dark:border-zinc-700";

/**
 * This week's PRP lifts (issue #911): the lifts the rotation pushes (UP-eligible)
 * and the ones it holds (STAY). In Advanced each lift can be pinned (always
 * pushed) or skipped (held this week) and the pushed count set by hand.
 * Nothing shows for a novice, whose every lift is pushed.
 */
export function RotationCard({
  context,
  settings,
}: {
  context: DprContext;
  settings: SettingsRow;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { rotation } = context;
  if (!rotation?.rotating || rotation.lifts.length === 0) return null;

  const advanced = showsPrpRotation(settings);
  const config = parseRotationConfig(settings.dprRotation);
  const week = rotation.week;

  async function change(change: Parameters<typeof changeRotation>[1]) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await changeRotation(settings.dprRotation, change, week);
      if (!result.ok) setError(result.error);
    } catch {
      setError("Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const name = (id: string) => {
    const exercise = context.exercises.get(id);
    return exercise ? exerciseDisplayName(exercise) : "Lift";
  };

  return (
    <section
      aria-label="This week's PRP lifts"
      className="flex flex-col gap-1 rounded-lg border border-zinc-300 px-4 py-3 dark:border-zinc-700"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
        This week
      </h2>
      <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
        {rotation.lifts.map((lift) => {
          const state = liftRotationState(context, settings.dprRotation, lift.exerciseId);
          return (
            <li key={lift.exerciseId} className="flex min-h-11 items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {name(lift.exerciseId)}
              </span>
              {lift.pushed ? (
                <CallMark call="increase" className="text-xs" />
              ) : rotationHolds(lift) ? (
                <CallMark call="hold" className="text-xs" />
              ) : null}
              {advanced && state && (
                <>
                  <button
                    type="button"
                    aria-label={`Pin ${name(lift.exerciseId)}`}
                    aria-pressed={state.pinned}
                    onClick={() =>
                      void change(
                        state.pinned ? { unpin: lift.exerciseId } : { pin: lift.exerciseId },
                      )
                    }
                    className={`press flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border ${state.pinned ? TOGGLE_ON : TOGGLE_OFF}`}
                  >
                    <Pin className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Skip ${name(lift.exerciseId)} this week`}
                    aria-pressed={state.skipped}
                    onClick={() =>
                      void change(
                        state.skipped
                          ? { unskip: lift.exerciseId, week }
                          : { skip: lift.exerciseId, week },
                      )
                    }
                    className={`press flex h-11 shrink-0 items-center justify-center rounded-lg border px-3 text-sm font-medium ${state.skipped ? TOGGLE_ON : TOGGLE_OFF}`}
                  >
                    Skip
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {advanced && (
        <div className="flex items-center justify-between gap-3 border-t border-zinc-200 pt-2 dark:border-zinc-800">
          <span className="text-sm font-medium">Pushed per week</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Fewer pushed lifts"
              disabled={rotation.count <= 1}
              onClick={() => void change({ count: rotation.count - 1 })}
              className="press flex h-11 w-11 items-center justify-center disabled:opacity-40"
            >
              <CircleMinus className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <span className="min-w-6 text-center text-base font-semibold tabular-nums">
              {rotation.count}
            </span>
            <button
              type="button"
              aria-label="More pushed lifts"
              disabled={rotation.count >= Math.min(rotation.lifts.length, DPR_ROTATION_COUNT_MAX)}
              onClick={() => void change({ count: rotation.count + 1 })}
              className="press flex h-11 w-11 items-center justify-center disabled:opacity-40"
            >
              <Plus className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={config.count === null}
              onClick={() => void change({ count: null })}
              className={`${TOGGLE} ml-1 flex-none px-3 ${config.count === null ? TOGGLE_ON : TOGGLE_OFF}`}
            >
              Auto
            </button>
          </div>
        </div>
      )}
      {error && <p className="allow-pwa-select text-xs text-red-600 dark:text-red-500">{error}</p>}
    </section>
  );
}

/**
 * Plan's line-up of this week's pushed PRP lifts (issue #911), one tap from
 * the PRP page. Nothing shows without a rotation (no block, or a novice).
 */
export function PlanRotationCard({ context }: { context: DprContext | null }) {
  const rotation = context?.rotation;
  if (!context || !rotation?.rotating) return null;
  const pushed = rotation.lifts.filter((lift) => lift.pushed);
  if (pushed.length === 0) return null;
  return (
    <section aria-label="This week's PRP lifts" className="flex flex-col gap-1">
      <Link href="/progression" data-ripple className="surface flex flex-col gap-1.5 px-3.5 py-3">
        <span className="flex items-center justify-between gap-3">
          <span className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            PRP this week
          </span>
          <CallMark call="increase" className="text-xs" />
        </span>
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {pushed.map((lift) => {
            const exercise = context.exercises.get(lift.exerciseId);
            return (
              <span key={lift.exerciseId} className="min-w-0 truncate text-base font-medium">
                {exercise ? exerciseDisplayName(exercise) : "Lift"}
              </span>
            );
          })}
        </span>
      </Link>
    </section>
  );
}
