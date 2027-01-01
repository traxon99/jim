import { type WorkoutStore, type WorkoutTables, uuidv7 } from "@jim/core";
import { type SqliteStore, openStore } from "../db";
import { readSettings } from "../settings";

/** The native `WorkoutStore`: what core's workout actions read and write in SQLite. */
export function workoutStore(store: SqliteStore): WorkoutStore {
  return {
    get: async <K extends keyof WorkoutTables>(table: K, id: string) =>
      (await store.get(table, id)) as WorkoutTables[K] | undefined,
    all: (table) => store.all(table),
    where: (table, field, ids) => store.where(table, field, ids),
    put: (table, row) => store.commit({ id: uuidv7(), table, entity: { ...row } }),
    deviceId: async () => (await store.getMeta()).deviceId,
    settings: () => readSettings(store),
  };
}

export const openWorkoutStore = async () => workoutStore(await openStore());
