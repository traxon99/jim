import type { JimDatabase } from "@/lib/db/schema";
import { db } from "@/lib/db/schema";
import { patchSettings } from "@/lib/settings";
import { type DprRotationChange, applyRotationChange, parseRotationConfig } from "@jim/core";
import type { DprContext } from "./calls";

/** A focused lift's place in this week's rotation, for the pin and skip controls (issue #911). */
export interface LiftRotationState {
  pushed: boolean;
  pinned: boolean;
  skipped: boolean;
}

/** Null when the lift isn't in the rotation: no block, or a novice, whose lifts are all pushed. */
export function liftRotationState(
  context: DprContext,
  rawConfig: unknown,
  exerciseId: string,
): LiftRotationState | null {
  const { rotation } = context;
  const entry = rotation?.lifts.find((lift) => lift.exerciseId === exerciseId);
  if (!rotation || !entry) return null;
  const config = parseRotationConfig(rawConfig);
  return {
    pushed: entry.pushed,
    pinned: config.pins.includes(exerciseId),
    skipped: config.skips.some(
      (skip) => skip.exerciseId === exerciseId && skip.week === rotation.week,
    ),
  };
}

/**
 * Pins, skips or sets the count (Advanced, issue #911). Sends the whole
 * config, as settings patch whole values; `week` is this week's first day.
 */
export async function changeRotation(
  current: unknown,
  change: DprRotationChange,
  week: string,
  database: JimDatabase = db,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const next = applyRotationChange(parseRotationConfig(current), change, week);
  return patchSettings(
    { dprRotation: { count: next.count, pins: [...next.pins], skips: [...next.skips] } },
    database,
  );
}
