import {
  type LocalStore,
  type OutboxEntry,
  SYNC_DATE_FIELDS,
  type SyncMeta,
  type SyncRow,
  type SyncTable,
  normalizeDates,
} from "@jim/core";
import { INDEXED_FIELDS, MIGRATIONS } from "./migrations";
import type { SqlDriver } from "./sql";

/** What changed: a synced table, the outbox, or one device-local value. */
export type StoreTopic = SyncTable | "outbox" | `kv:${string}`;

export interface SqliteStore extends LocalStore {
  /** Every row of a table, tombstones included. */
  all<T>(table: SyncTable): Promise<T[]>;
  get(table: SyncTable, id: string): Promise<SyncRow | undefined>;
  /** Every row whose `field` is one of `values`. Only for a field in `INDEXED_FIELDS`. */
  where<T>(table: SyncTable, field: string, values: readonly string[]): Promise<T[]>;
  /** A device-local value that never syncs, such as the cached settings. */
  readValue<T>(key: string): Promise<T | null>;
  writeValue(key: string, value: unknown): Promise<void>;
  /** Deletes every row, the outbox and the cursor: this account leaves the device. */
  clear(): Promise<void>;
  /** Called after each committed write with what it touched. Returns a cleanup. */
  subscribe(listener: (topics: readonly StoreTopic[]) => void): () => void;
}

const META_KEY = "syncMeta";

/** The topic of the device id and sync cursor, written when a pull has finished. */
export const META_TOPIC = `kv:${META_KEY}` as const;

const UPSERT = "ON CONFLICT (id) DO UPDATE SET data = excluded.data";

/** Brings the database up to the newest schema, one version per transaction. */
async function migrate(sql: SqlDriver): Promise<void> {
  const row = await sql.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
  for (let version = row?.user_version ?? 0; version < MIGRATIONS.length; version++) {
    await sql.execAsync(
      `BEGIN IMMEDIATE;\n${MIGRATIONS[version]}\nPRAGMA user_version = ${version + 1};\nCOMMIT;`,
    );
  }
}

/**
 * The native app's `LocalStore` (ADR-031), on one SQLite connection.
 * `newDeviceId` is asked once, for a database that has no device id yet.
 */
export async function createSqliteStore(
  sql: SqlDriver,
  newDeviceId: () => Promise<string>,
): Promise<SqliteStore> {
  await sql.execAsync("PRAGMA journal_mode = WAL;");
  await migrate(sql);

  const tableNames = new Set(
    (
      await sql.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    ).map((table) => table.name),
  );
  const isSynced = (name: string): name is SyncTable =>
    Object.hasOwn(SYNC_DATE_FIELDS, name) && tableNames.has(name);

  const parseRow = (table: SyncTable, data: string) =>
    normalizeDates(JSON.parse(data) as SyncRow, SYNC_DATE_FIELDS[table]);

  const listeners = new Set<(topics: readonly StoreTopic[]) => void>();
  let lastWrite: Promise<unknown> = Promise.resolve();

  /**
   * One write at a time: every query shares the connection, so a second
   * write started mid-transaction would become part of it.
   */
  function write<T>(topics: readonly StoreTopic[], task: () => Promise<T>): Promise<T> {
    const run = async () => {
      await sql.execAsync("BEGIN IMMEDIATE");
      let result: T;
      try {
        result = await task();
        await sql.execAsync("COMMIT");
      } catch (error) {
        await sql.execAsync("ROLLBACK").catch(() => {});
        throw error;
      }
      for (const listener of listeners) listener(topics);
      return result;
    };
    const result = lastWrite.then(run, run);
    lastWrite = result.catch(() => {});
    return result;
  }

  async function readValue<T>(key: string): Promise<T | null> {
    const row = await sql.getFirstAsync<{ value: string }>(
      "SELECT value FROM kv WHERE key = ?",
      key,
    );
    return row ? (JSON.parse(row.value) as T) : null;
  }

  const putValue = (key: string, value: unknown) =>
    sql.runAsync(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      key,
      JSON.stringify(value),
    );

  /** Inside `write` only, so two first reads can't make two device ids. */
  async function metaInWrite(): Promise<SyncMeta> {
    const existing = await readValue<SyncMeta>(META_KEY);
    if (existing) return existing;
    const created: SyncMeta = {
      cursor: 0,
      deviceId: await newDeviceId(),
      schemaVersion: MIGRATIONS.length,
    };
    await putValue(META_KEY, created);
    return created;
  }

  return {
    schemaVersion: MIGRATIONS.length,

    async commit({ id, table, entity }) {
      if (!isSynced(table)) throw new Error(`No local table "${table}"`);
      const data = JSON.stringify(entity);
      await write([table, "outbox"], async () => {
        await sql.runAsync(
          `INSERT INTO "${table}" (id, data) VALUES (?, ?) ${UPSERT}`,
          (entity as SyncRow).id,
          data,
        );
        await sql.runAsync(
          "INSERT INTO outbox (id, table_name, entity) VALUES (?, ?, ?)",
          id,
          table,
          data,
        );
      });
    },

    async readOutbox() {
      const rows = await sql.getAllAsync<{
        id: string;
        table_name: SyncTable;
        entity: string;
        failures: number;
      }>("SELECT id, table_name, entity, failures FROM outbox ORDER BY id");
      return rows.map(
        (row): OutboxEntry => ({
          id: row.id,
          table: row.table_name,
          entity: parseRow(row.table_name, row.entity),
          failures: row.failures,
        }),
      );
    },

    async ackOutbox(ids) {
      if (ids.length === 0) return;
      await write(["outbox"], () =>
        sql.runAsync(
          "DELETE FROM outbox WHERE id IN (SELECT value FROM json_each(?))",
          JSON.stringify(ids),
        ),
      );
    },

    async recordRejections(ids) {
      if (ids.length === 0) return;
      await write(["outbox"], () =>
        sql.runAsync(
          "UPDATE outbox SET failures = failures + 1 WHERE id IN (SELECT value FROM json_each(?))",
          JSON.stringify(ids),
        ),
      );
    },

    async countOutbox(maxFailures) {
      const row = await sql.getFirstAsync<{ queued: number; stuck: number }>(
        "SELECT count(*) AS queued, count(CASE WHEN failures >= ? THEN 1 END) AS stuck FROM outbox",
        maxFailures,
      );
      return { queued: row?.queued ?? 0, stuck: row?.stuck ?? 0 };
    },

    async mergeRows(table, rows, shouldReplace) {
      if (!isSynced(table) || rows.length === 0) return;
      // Two statements however many rows: each one is a trip to native code,
      // and a first pull brings thousands.
      await write([table], async () => {
        const stored = await sql.getAllAsync<{ data: string }>(
          `SELECT data FROM "${table}" WHERE id IN (SELECT value FROM json_each(?))`,
          JSON.stringify(rows.map((row) => row.id)),
        );
        const current = new Map<string, SyncRow>();
        for (const { data } of stored) {
          const row = parseRow(table, data);
          current.set(row.id, row);
        }
        const accepted = new Map<string, string>();
        for (const row of rows) {
          if (!shouldReplace(row, current.get(row.id))) continue;
          current.set(row.id, row);
          accepted.set(row.id, JSON.stringify(row));
        }
        if (accepted.size === 0) return;
        // "WHERE true" keeps SQLite from reading ON CONFLICT as a join's ON.
        await sql.runAsync(
          `INSERT INTO "${table}" (id, data)
           SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
           FROM json_each(?) WHERE true ${UPSERT}`,
          JSON.stringify([...accepted]),
        );
      });
    },

    getMeta: () => write([], metaInWrite),

    async setCursor(cursor, schemaVersion) {
      const stored = await readValue<SyncMeta>(META_KEY);
      if (stored?.cursor === cursor && stored.schemaVersion === schemaVersion) return;
      await write([META_TOPIC], async () => {
        await putValue(META_KEY, { ...(await metaInWrite()), cursor, schemaVersion });
      });
    },

    async all<T>(table: SyncTable) {
      const rows = await sql.getAllAsync<{ data: string }>(`SELECT data FROM "${table}"`);
      return rows.map((row) => parseRow(table, row.data) as T);
    },

    async get(table, id) {
      const row = await sql.getFirstAsync<{ data: string }>(
        `SELECT data FROM "${table}" WHERE id = ?`,
        id,
      );
      return row ? parseRow(table, row.data) : undefined;
    },

    async where<T>(table: SyncTable, field: string, values: readonly string[]) {
      if (!INDEXED_FIELDS[table]?.includes(field))
        throw new Error(`${table}.${field} isn't indexed`);
      if (values.length === 0) return [];
      const rows = await sql.getAllAsync<{ data: string }>(
        `SELECT data FROM "${table}" WHERE json_extract(data, '$.${field}') IN (SELECT value FROM json_each(?))`,
        JSON.stringify(values),
      );
      return rows.map((row) => parseRow(table, row.data) as T);
    },

    readValue,

    async writeValue(key, value) {
      // Settings are fetched every minute and rarely change: no write, no re-render.
      const stored = await readValue(key);
      if (JSON.stringify(stored) === JSON.stringify(value ?? null)) return;
      await write([`kv:${key}`], () => putValue(key, value ?? null));
    },

    async clear() {
      const synced = [...tableNames].filter(isSynced);
      const keys = await sql.getAllAsync<{ key: string }>("SELECT key FROM kv");
      const values = keys.map(({ key }): StoreTopic => `kv:${key}`);
      await write([...synced, "outbox", ...values], async () => {
        for (const name of [...synced, "outbox", "kv"]) await sql.runAsync(`DELETE FROM "${name}"`);
      });
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
