export type SqlValue = string | number | null;

/**
 * The little of expo-sqlite the store uses, so its tests can run the same SQL
 * on Node's own SQLite.
 */
export interface SqlDriver {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: SqlValue[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
}
