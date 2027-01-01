import type { LocalStore, OutboxEntry, SyncMeta, SyncRow } from "../store";
import { SYNC_TABLES } from "../types";

export interface MemoryStore extends LocalStore {
  rows(table: string): SyncRow[];
}

/** A `LocalStore` in plain maps: the reference the real stores are held to, for tests only. */
export function createMemoryStore({ schemaVersion = 1 } = {}): MemoryStore {
  const tables = new Map<string, Map<string, SyncRow>>(
    SYNC_TABLES.map((name) => [name, new Map()]),
  );
  const outbox = new Map<string, OutboxEntry>();
  const meta: SyncMeta = { cursor: 0, deviceId: crypto.randomUUID(), schemaVersion };

  return {
    schemaVersion,
    rows: (table) => [...(tables.get(table)?.values() ?? [])],
    async commit(mutation) {
      const row = structuredClone(mutation.entity) as SyncRow;
      tables.get(mutation.table)?.set(row.id, row);
      outbox.set(mutation.id, structuredClone(mutation));
    },
    async readOutbox() {
      return [...outbox.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    },
    async ackOutbox(ids) {
      for (const id of ids) outbox.delete(id);
    },
    async recordRejections(ids) {
      for (const id of ids) {
        const entry = outbox.get(id);
        if (entry) outbox.set(id, { ...entry, failures: (entry.failures ?? 0) + 1 });
      }
    },
    async countOutbox(maxFailures) {
      const entries = [...outbox.values()];
      return {
        queued: entries.length,
        stuck: entries.filter((entry) => (entry.failures ?? 0) >= maxFailures).length,
      };
    },
    async mergeRows(table, rows, shouldReplace) {
      const stored = tables.get(table);
      if (!stored) return;
      for (const row of rows) {
        if (shouldReplace(row, stored.get(row.id))) stored.set(row.id, structuredClone(row));
      }
    },
    async getMeta() {
      return { ...meta };
    },
    async setCursor(cursor, version) {
      meta.cursor = cursor;
      meta.schemaVersion = version;
    },
  };
}
