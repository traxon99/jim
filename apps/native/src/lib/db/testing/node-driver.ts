import type { SqlDriver, SqlValue } from "../sql";

// Vite rewrites a "node:sqlite" import to "sqlite", which doesn't exist.
export const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
export type NodeDatabase = InstanceType<typeof DatabaseSync>;

/** The store's SQL on Node's SQLite. Each call yields first, as the native module's do. */
export function driver(database: NodeDatabase = new DatabaseSync(":memory:")): SqlDriver {
  const later = async <T>(query: () => T) => {
    await Promise.resolve();
    return query();
  };
  return {
    execAsync: (sql) => later(() => database.exec(sql)),
    runAsync: (sql, ...params: SqlValue[]) => later(() => database.prepare(sql).run(...params)),
    getAllAsync: <T>(sql: string, ...params: SqlValue[]) =>
      later(() => database.prepare(sql).all(...params) as T[]),
    getFirstAsync: <T>(sql: string, ...params: SqlValue[]) =>
      later(() => (database.prepare(sql).get(...params) as T | undefined) ?? null),
  };
}
