import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, type ProgramRow, db } from "@/lib/db/schema";
import { patchSettings } from "@/lib/settings";
import { getDeviceId } from "@/lib/sync/engine";
import {
  type DprGoal,
  type LiftTier,
  type TierOverrides,
  parseTierOverrides,
  programDprGoal,
} from "@jim/core";

/**
 * Sets what a program's PRP trains for (issue #907): strength, size or both.
 * Stored on the program row, so it syncs like the rest of the program.
 */
export async function setProgramGoal(
  program: ProgramRow,
  goal: DprGoal,
  database: JimDatabase = db,
): Promise<void> {
  if (programDprGoal(program) === goal && program.dprGoal) return;
  await mutate(
    "programs",
    { ...program, dprGoal: goal, updatedAt: new Date(), deviceId: await getDeviceId(database) },
    database,
  );
}

/**
 * Overrides one lift's tier (Advanced, issue #907), or clears it with `null`
 * so the inferred tier applies again. Sends the whole map: settings patch
 * whole values.
 */
export async function setTierOverride(
  current: unknown,
  exerciseId: string,
  tier: LiftTier | null,
  database: JimDatabase = db,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const next: Record<string, LiftTier> = { ...(parseTierOverrides(current) as TierOverrides) };
  if (tier === null) delete next[exerciseId];
  else next[exerciseId] = tier;
  return patchSettings({ dprTierOverrides: next }, database);
}
