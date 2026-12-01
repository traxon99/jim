import {
  type DprGoal,
  type LiftTier,
  currentBlockOf,
  liftTier,
  parseTierOverrides,
  programDprGoal,
} from "@jim/core";
import { dprBlocks, programs, users } from "@jim/db";
import { eq, sql } from "drizzle-orm";
import type { UserContext } from "../context.js";
import { withUserWrite } from "../context.js";
import { MCP_DEVICE_ID } from "./create-routine.js";
import { findProgram } from "./programs.js";
import { resolveExercise } from "./resolve-exercise.js";

export interface SetPrpGoalInput {
  goal: DprGoal;
  /** A program id or name; omit for the running PRP block's program, else the active one. */
  program?: string;
  dryRun?: boolean;
}

/**
 * The PRP goal on a program (issue #907), the same write as the program
 * editor's PRP goal: strength, size or both.
 */
export async function setPrpGoal(context: UserContext, input: SetPrpGoalInput) {
  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    let program: typeof programs.$inferSelect;
    if (input.program) {
      program = await findProgram(tx, input.program);
    } else {
      const block = currentBlockOf(await tx.select().from(dprBlocks));
      const live = (await tx.select().from(programs)).filter((row) => !row.deletedAt);
      const found =
        live.find((row) => row.id === block?.programId) ?? live.find((row) => row.isActive);
      if (!found) throw new Error("No active program. Name the program to set the goal on.");
      program = found;
    }
    const previous = programDprGoal(program);
    if (previous !== input.goal) {
      await tx
        .update(programs)
        .set({
          dprGoal: input.goal,
          updatedAt: new Date(),
          deviceId: MCP_DEVICE_ID,
          serverSeq: sql`nextval('sync_seq')`,
        })
        .where(eq(programs.id, program.id));
    }
    return {
      program: { id: program.id, name: program.name },
      previous,
      goal: input.goal,
      changed: previous !== input.goal,
    };
  });
}

export interface SetPrpTierInput {
  /** An exercise id or name. */
  exercise: string;
  /** main, secondary or accessory; "auto" clears the override so the inferred tier applies. */
  tier: LiftTier | "auto";
  dryRun?: boolean;
}

/** A lift's tier override (issue #907), the same as the PRP page's Advanced tier picker. */
export async function setPrpTier(context: UserContext, input: SetPrpTierInput) {
  return withUserWrite(context, input.dryRun ?? false, async (tx) => {
    const exercise = await resolveExercise(tx, context.userId, input.exercise);
    const [user] = await tx.select().from(users).where(eq(users.id, context.userId));
    if (!user) throw new Error("No settings row for this user yet — open Jim once first.");
    const overrides = { ...parseTierOverrides(user.dprTierOverrides) };
    const previous = overrides[exercise.id] ?? null;
    if (input.tier === "auto") delete overrides[exercise.id];
    else overrides[exercise.id] = input.tier;
    const next = overrides[exercise.id] ?? null;
    if (next !== previous) {
      await tx
        .update(users)
        .set({ dprTierOverrides: overrides })
        .where(eq(users.id, context.userId));
    }
    const inferred = liftTier(exercise);
    return {
      exercise: { id: exercise.id, name: exercise.name },
      inferredTier: inferred,
      previousOverride: previous,
      override: next,
      tier: next ?? inferred,
    };
  });
}
