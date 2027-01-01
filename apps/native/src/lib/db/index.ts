import { uuidv7 } from "@jim/core";
import { openDatabaseAsync } from "expo-sqlite";
import { type SqliteStore, createSqliteStore } from "./sqlite-store";

export { META_TOPIC, type SqliteStore, type StoreTopic } from "./sqlite-store";

let opening: Promise<SqliteStore> | null = null;

/** The app's one store. Everything on this phone reads and writes through it. */
export function openStore(): Promise<SqliteStore> {
  opening ??= openDatabaseAsync("jim.db").then((database) =>
    createSqliteStore(database, async () => uuidv7()),
  );
  return opening;
}
