import type { LocalStore, SyncRow } from "@jim/core";
import type { EntityTable } from "dexie";
import type { JimDatabase, SyncMetaRow } from "../db/schema";

const META_ID = "meta" as const;

type AnyTable = EntityTable<SyncRow, "id">;

/** One store per database, so the engine's single-flight guard sees the same one every time. */
const stores = new WeakMap<JimDatabase, LocalStore>();

/** The web's `LocalStore` (ADR-031): the sync engine's view of IndexedDB. */
export function dexieStore(database: JimDatabase): LocalStore {
  const existing = stores.get(database);
  if (existing) return existing;
  const store = createDexieStore(database);
  stores.set(database, store);
  return store;
}

function createDexieStore(database: JimDatabase): LocalStore {
  // Undefined for a name this database has no table for.
  const tableFor = (name: string) =>
    (database as unknown as Record<string, AnyTable | undefined>)[name];

  async function getMeta(): Promise<SyncMetaRow> {
    const existing = await database.syncMeta.get(META_ID);
    if (existing) return existing;
    const created: SyncMetaRow = {
      id: META_ID,
      cursor: 0,
      deviceId: crypto.randomUUID(),
      schemaVersion: database.verno,
    };
    await database.syncMeta.put(created);
    return created;
  }

  return {
    get schemaVersion() {
      return database.verno;
    },

    async commit(mutation) {
      const table = tableFor(mutation.table);
      if (!table) throw new Error(`No local table "${mutation.table}"`);
      await database.transaction("rw", table, database.outbox, async () => {
        await table.put(mutation.entity as SyncRow);
        await database.outbox.put(mutation);
      });
    },

    readOutbox: async () => database.outbox.orderBy("id").toArray(),

    async ackOutbox(ids) {
      await database.outbox.bulkDelete([...ids]);
    },

    async recordRejections(ids) {
      await database.transaction("rw", database.outbox, async () => {
        const entries = await database.outbox.bulkGet([...ids]);
        await database.outbox.bulkPut(
          entries
            .filter((entry) => entry !== undefined)
            .map((entry) => ({ ...entry, failures: (entry.failures ?? 0) + 1 })),
        );
      });
    },

    async countOutbox(maxFailures) {
      const queued = await database.outbox.count();
      const stuck =
        queued === 0
          ? 0
          : await database.outbox.filter((entry) => (entry.failures ?? 0) >= maxFailures).count();
      return { queued, stuck };
    },

    async mergeRows(name, rows, shouldReplace) {
      const table = tableFor(name);
      if (!table) return;
      await database.transaction("rw", table, async () => {
        for (const row of rows) {
          if (shouldReplace(row, await table.get(row.id))) await table.put(row);
        }
      });
    },

    async getMeta() {
      const { id: _, ...meta } = await getMeta();
      return meta;
    },

    async setCursor(cursor, schemaVersion) {
      await database.syncMeta.put({ ...(await getMeta()), cursor, schemaVersion });
    },
  };
}
