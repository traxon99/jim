import {
  DPR_ROTATION_COUNT_MAX,
  type DprRotationChange,
  type DprRotationConfig,
  applyRotationChange,
  currentBlockOf,
  dayKey,
  isValidTimeZone,
  parseRotationConfig,
  rotationWeekOf,
} from "@jim/core";
import { dprBlockLifts, dprBlocks, users } from "@jim/db";
import { and, eq, isNull } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { dprStatusFromRows, loadDprStatusInput } from "./dpr-status.js";
import { resolveExercise } from "./resolve-exercise.js";

export interface SetPrpRotationInput {
  /** Exercise ids or names to always push. */
  pin?: readonly string[];
  /** Exercise ids or names to stop pinning. */
  unpin?: readonly string[];
  /** Exercise ids or names to hold for this week. */
  skip?: readonly string[];
  /** Exercise ids or names whose skip for this week is lifted. */
  unskip?: readonly string[];
  /** Pushed lifts per week, 1–30; "auto" returns to PRP's own number. */
  count?: number | "auto";
  dryRun?: boolean;
}

/**
 * PRP's rotation config (issue #911), the same writes as the PRP page's
 * Advanced pin, skip and count controls and the exercise ⋯ menu: pin a lift
 * so it is always pushed, skip it for this week so it's held, or set how many
 * lifts are pushed. Returns the week's pushed and held lifts as they come out.
 */
export async function setPrpRotation(context: UserContext, input: SetPrpRotationInput) {
  const pin = input.pin ?? [];
  const unpin = input.unpin ?? [];
  const skip = input.skip ?? [];
  const unskip = input.unskip ?? [];
  if (pin.length + unpin.length + skip.length + unskip.length === 0 && input.count === undefined) {
    throw new Error("Name a lift to pin, unpin, skip or unskip, or set a count.");
  }
  if (
    typeof input.count === "number" &&
    !(Number.isInteger(input.count) && input.count >= 1 && input.count <= DPR_ROTATION_COUNT_MAX)
  ) {
    throw new Error(`The count is a whole number from 1 to ${DPR_ROTATION_COUNT_MAX}, or auto.`);
  }

  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const status = await loadDprStatusInput(tx, context.userId);
    const block = currentBlockOf(await tx.select().from(dprBlocks));
    if (!block) {
      throw new Error("No PRP block is running. Start one in the app on the PRP page first.");
    }
    const focused = new Set(
      (
        await tx
          .select()
          .from(dprBlockLifts)
          .where(and(eq(dprBlockLifts.blockId, block.id), isNull(dprBlockLifts.deletedAt)))
      ).map((lift) => lift.exerciseId),
    );
    const zone = status.timeZone && isValidTimeZone(status.timeZone) ? status.timeZone : "UTC";
    const week = rotationWeekOf(dayKey(status.now, zone), status.user.weekStart ?? 0);

    const changes: DprRotationChange[] = [];
    const named = async (queries: readonly string[], needsFocus: boolean) => {
      const found: { id: string; name: string }[] = [];
      for (const query of queries) {
        const exercise = await resolveExercise(tx, context.userId, query);
        if (needsFocus && !focused.has(exercise.id)) {
          throw new Error(`${exercise.name} isn't a focused lift in this block.`);
        }
        found.push({ id: exercise.id, name: exercise.name });
      }
      return found;
    };
    const pinned = await named(pin, true);
    const unpinned = await named(unpin, false);
    const skipped = await named(skip, true);
    const unskipped = await named(unskip, false);
    for (const { id } of unpinned) changes.push({ unpin: id });
    for (const { id } of pinned) changes.push({ pin: id });
    for (const { id } of unskipped) changes.push({ unskip: id, week });
    for (const { id } of skipped) changes.push({ skip: id, week });
    if (input.count !== undefined)
      changes.push({ count: input.count === "auto" ? null : input.count });

    const previous = parseRotationConfig(status.user.dprRotation);
    const next = changes.reduce<DprRotationConfig>(
      (config, change) => applyRotationChange(config, change, week),
      previous,
    );
    const changed = JSON.stringify(previous) !== JSON.stringify(next);
    if (changed) {
      await tx
        .update(users)
        .set({ dprRotation: { count: next.count, pins: [...next.pins], skips: [...next.skips] } })
        .where(eq(users.id, context.userId));
    }

    const after = dprStatusFromRows({ ...status, user: { ...status.user, dprRotation: next } });
    return {
      week,
      changed,
      pinned: pinned.map((l) => l.name),
      unpinned: unpinned.map((l) => l.name),
      skipped: skipped.map((l) => l.name),
      unskipped: unskipped.map((l) => l.name),
      config: {
        count: next.count,
        pins: next.pins,
        skips: next.skips.filter((s) => s.week === week),
      },
      rotation: after.rotation,
      lifts: after.lifts.map((lift) => ({
        exercise: lift.exercise,
        pushed: lift.rotation?.pushed ?? null,
        reason: lift.rotation?.reason ?? null,
      })),
    };
  });
}
