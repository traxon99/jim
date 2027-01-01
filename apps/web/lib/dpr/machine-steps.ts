import { type JimDatabase, db } from "@/lib/db/schema";
import { DEFAULT_SETTINGS, patchSettings } from "@/lib/settings";
import { type MachineStep, withMachineStep } from "@jim/core";

/**
 * Saves corrections to one lift's machine steps (issue #852), by gym; null
 * goes back to what Jim works out. Settings patch whole values, so it starts
 * from the row as it is now.
 */
export async function saveMachineSteps(
  exerciseId: string,
  changes: ReadonlyMap<string | null, MachineStep | null>,
  database: JimDatabase = db,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (changes.size === 0) return { ok: true };
  let next: unknown = ((await database.settings.get("me")) ?? DEFAULT_SETTINGS).machineSteps;
  for (const [gymId, step] of changes) next = withMachineStep(next, exerciseId, gymId, step);
  return patchSettings({ machineSteps: next as typeof DEFAULT_SETTINGS.machineSteps }, database);
}
