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
