import {
  DPR_MAX_FOCUS,
  DPR_PRESETS,
  baselineE1rm,
  buildDprSnapshot,
  computeGoal,
  currentBlockOf,
  e1rmSeries,
  isDprFocusable,
  uuidv7,
} from "@jim/core";
import {
  dprBlockLifts,
  dprBlocks,
  exercises,
  routineExercises,
  routines,
  sessionExercises,
  sessions,
  sets,
  sickDays,
  users,
} from "@jim/db";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { MCP_DEVICE_ID } from "./create-routine.js";
import { resolveExercise } from "./resolve-exercise.js";

export interface SetPrpFocusInput {
  /** Exercise ids or names to focus, appended in this order. */
  add?: readonly string[];
  /** Exercise ids or names to stop focusing. */
  remove?: readonly string[];
  dryRun?: boolean;
}

function numeric(value: number | null): string | null {
  return value === null ? null : value.toFixed(2);
}

/**
 * The PRP block editor's "Focused lifts" (issue #887), the same write as the
 * app's `updateBlockFocus`: removed lifts are tombstoned, added ones get a
 * baseline and goal as of now at the block's own preset and experience, and
 * positions are renumbered to the new order. Up to DPR_MAX_FOCUS lifts.
 */
export async function setPrpFocus(context: UserContext, input: SetPrpFocusInput) {
  const add = input.add ?? [];
  const remove = input.remove ?? [];
  if (add.length === 0 && remove.length === 0) {
    throw new Error("Name at least one lift to add or remove.");
  }

  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, context.userId));
    if (!user) throw new Error("No settings row for this user yet — open Jim once first.");
    const block = currentBlockOf(await tx.select().from(dprBlocks));
    if (!block) {
      throw new Error("No PRP block is running. Start one in the app on the PRP page first.");
    }

    const existing = (
      await tx
        .select()
        .from(dprBlockLifts)
        .where(and(eq(dprBlockLifts.blockId, block.id), isNull(dprBlockLifts.deletedAt)))
    ).sort((a, b) => a.position - b.position);

    const removeIds = new Set<string>();
    for (const query of remove) {
      const exercise = await resolveExercise(tx, context.userId, query);
      if (!existing.some((lift) => lift.exerciseId === exercise.id)) {
        throw new Error(`${exercise.name} isn't a focused lift in this block.`);
      }
      removeIds.add(exercise.id);
    }

    const wanted = existing.map((lift) => lift.exerciseId).filter((id) => !removeIds.has(id));
    const added: { id: string; name: string }[] = [];
    for (const query of add) {
      const exercise = await resolveExercise(tx, context.userId, query);
      if (!isDprFocusable(exercise)) {
        throw new Error(
          `${exercise.name} isn't a weighted lift, so PRP can't call a weight for it.`,
        );
      }
      if (wanted.includes(exercise.id)) continue;
      wanted.push(exercise.id);
      added.push({ id: exercise.id, name: exercise.name });
    }
    if (wanted.length === 0) throw new Error("A PRP block needs at least one focused lift.");
    if (wanted.length > DPR_MAX_FOCUS) {
      throw new Error(
        `PRP focuses on at most ${DPR_MAX_FOCUS} lifts; this would make ${wanted.length}. Remove some first.`,
      );
    }

    const now = new Date();
    const stamp = { updatedAt: now, deviceId: MCP_DEVICE_ID, serverSeq: sql`nextval('sync_seq')` };
    for (const lift of existing) {
      if (removeIds.has(lift.exerciseId)) {
        await tx
          .update(dprBlockLifts)
          .set({ deletedAt: now, ...stamp })
          .where(eq(dprBlockLifts.id, lift.id));
      }
    }

    // History only matters for a lift being added: its baseline is as of now.
    const snapshot =
      added.length === 0
        ? null
        : buildDprSnapshot(
            {
              sessions: await tx.select().from(sessions),
              sessionExercises: await tx.select().from(sessionExercises),
              sets: await tx.select().from(sets),
              routines: await tx.select().from(routines),
              routineExercises: await tx.select().from(routineExercises),
              sickDays: await tx.select().from(sickDays),
            },
            { low: user.dprDefaultRepLow, high: user.dprDefaultRepHigh },
          );
    const byExercise = new Map(existing.map((lift) => [lift.exerciseId, lift]));
    for (const [position, exerciseId] of wanted.entries()) {
      const current = byExercise.get(exerciseId);
      if (current) {
        if (current.position !== position) {
          await tx
            .update(dprBlockLifts)
            .set({ position, ...stamp })
            .where(eq(dprBlockLifts.id, current.id));
        }
        continue;
      }
      const baseline = snapshot
        ? baselineE1rm(e1rmSeries(snapshot.history, exerciseId), now)
        : null;
      const goal =
        baseline === null
          ? null
          : computeGoal(baseline, block.experience, DPR_PRESETS[block.aggressiveness], block.weeks);
      await tx.insert(dprBlockLifts).values({
        id: uuidv7(),
        userId: context.userId,
        blockId: block.id,
        exerciseId,
        position,
        baselineE1rm: numeric(baseline),
        goalE1rm: numeric(goal),
        updatedAt: now,
        deviceId: MCP_DEVICE_ID,
      });
    }

    const names = new Map(
      (
        await tx
          .select({ id: exercises.id, name: exercises.name })
          .from(exercises)
          .where(inArray(exercises.id, [...wanted, ...removeIds]))
      ).map((row) => [row.id, row.name]),
    );
    const lifts = (
      await tx
        .select()
        .from(dprBlockLifts)
        .where(and(eq(dprBlockLifts.blockId, block.id), isNull(dprBlockLifts.deletedAt)))
    )
      .sort((a, b) => a.position - b.position)
      .map((lift) => ({
        exercise: { id: lift.exerciseId, name: names.get(lift.exerciseId) ?? null },
        baselineE1rm: lift.baselineE1rm === null ? null : Number(lift.baselineE1rm),
        goalE1rm: lift.goalE1rm === null ? null : Number(lift.goalE1rm),
      }));

    // ADR-016: a custom progression rule beats PRP on the same lift.
    const ruled = added.length
      ? await tx
          .selectDistinct({ exerciseId: routineExercises.exerciseId })
          .from(routineExercises)
          .where(
            and(
              inArray(
                routineExercises.exerciseId,
                added.map((exercise) => exercise.id),
              ),
              isNotNull(routineExercises.progressionRule),
              isNull(routineExercises.deletedAt),
            ),
          )
      : [];
    const warnings = ruled.map(
      ({ exerciseId }) =>
        `${names.get(exerciseId) ?? "A lift"} has a custom progression rule in a routine, which sets its weight instead of PRP until the rule is removed.`,
    );

    return {
      enabled: user.dprEnabled,
      added,
      removed: [...removeIds].map((id) => ({ id, name: names.get(id) ?? null })),
      lifts,
      ...(warnings.length ? { warnings } : {}),
    };
  });
}
