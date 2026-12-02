"use client";

import type { DprBlockRow } from "@/lib/db/schema";
import { blockWeekNumber, isRunningPhase } from "@jim/core";
import { EXPERIENCE_LABELS, PRESET_LABELS, formatDate } from "./labels";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "Week 4 of 12" with the block's snapshot settings and its end date — the
 * effective one, pushed back by any layoffs (issue #214). A rolling phase
 * (issue #917) has no end: "Week 4" and its next deload week.
 */
export function BlockHeader({
  block,
  effectiveEnd,
  now,
  deloadWeek = false,
  nextDeload = null,
}: {
  block: DprBlockRow;
  effectiveEnd: Date;
  now: Date;
  /** This week is a deload week inside the block (issue #915). */
  deloadWeek?: boolean;
  /** A phase's next deload week (`phaseForecastDate`). */
  nextDeload?: Date | null;
}) {
  const week = blockWeekNumber(block, now);
  const phase = isRunningPhase(block);
  const shifted = !phase && effectiveEnd.getTime() - block.endsAt.getTime() >= DAY_MS;
  const deload = block.status === "deload" || deloadWeek;

  return (
    <section className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {deload ? "Deload week" : phase ? `Week ${week}` : `Week ${week} of ${block.weeks}`}
        </h2>
        {phase ? (
          nextDeload && (
            <span className="text-xs text-zinc-500 dark:text-zinc-500">
              deload {formatDate(nextDeload)}
            </span>
          )
        ) : (
          <span className="text-xs text-zinc-500 dark:text-zinc-500">
            ends {formatDate(effectiveEnd)}
            {shifted && " (moved for time off)"}
          </span>
        )}
      </div>
      <p className="text-xs text-zinc-500 dark:text-zinc-500">
        {deload
          ? "Same weights, fewer sets."
          : phase
            ? `${PRESET_LABELS[block.aggressiveness]} · ${EXPERIENCE_LABELS[block.experience]}`
            : `${PRESET_LABELS[block.aggressiveness]} · goals set for ${EXPERIENCE_LABELS[block.experience].toLowerCase()}`}
      </p>
    </section>
  );
}
