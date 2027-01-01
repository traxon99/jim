import { uuidv7 } from "@jim/core";
import { dexieStore } from "../sync/dexie-store";
import { type JimDatabase, type SyncTableRowMap, db } from "./schema";

/**
 * Writes an entity and its outbox entry in one Dexie transaction — the two
 * are never allowed to happen without each other (docs/ARCHITECTURE.md §1),
 * so a mutation can never be visible locally without also being queued to
 * reach Postgres, or vice versa.
 */
export async function mutate<K extends keyof SyncTableRowMap>(
  table: K,
  entity: SyncTableRowMap[K],
  database: JimDatabase = db,
): Promise<void> {
  await dexieStore(database).commit({ id: uuidv7(), table, entity });
}
