import { mutate } from "@/lib/db/mutate";
import type { JimDatabase, SyncTableRowMap } from "@/lib/db/schema";
import { DEFAULT_SETTINGS } from "@/lib/settings/defaults";
import { getDeviceId } from "@/lib/sync/engine";
import type { WorkoutStore, WorkoutTables } from "@jim/core";
import type { EntityTable } from "dexie";

// Fails to compile when core's hand-written rows and the real ones drift
// apart, in either direction.
type Matches<A, B> = [A, B] extends [B, A] ? true : never;
const _rowsMatch: { [K in keyof WorkoutTables]: Matches<WorkoutTables[K], SyncTableRowMap[K]> } = {
  sessions: true,
  sessionExercises: true,
  sets: true,
  personalRecords: true,
  exercises: true,
  routines: true,
  routineExercises: true,
  exercisePreferences: true,
  bodyMeasurements: true,
  sickDays: true,
};

/** The web's `WorkoutStore`: what core's workout actions read and write in IndexedDB. */
export function workoutStore(database: JimDatabase): WorkoutStore {
  const table = <K extends keyof WorkoutTables>(name: K) =>
    database[name] as unknown as EntityTable<WorkoutTables[K] & { id: string }, "id">;
  return {
    get: async (name, id) => table(name).get(id as never),
    all: async (name) => table(name).toArray(),
    where: async (name, field, ids) =>
      table(name)
        .where(field)
        .anyOf([...ids])
        .toArray(),
    put: (name, row) => mutate(name, row as SyncTableRowMap[typeof name], database),
    deviceId: () => getDeviceId(database),
    settings: async () => (await database.settings.get("me")) ?? DEFAULT_SETTINGS,
  };
}
