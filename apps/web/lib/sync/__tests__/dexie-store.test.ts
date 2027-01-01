import { localStoreContract } from "@jim/core/sync-testing";
import { afterEach, describe, expect, it } from "vitest";
import { type JimDatabase, createTestDb } from "../../db/schema";
import { dexieStore } from "../dexie-store";

const databases: JimDatabase[] = [];

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.delete()));
});

describe("Dexie store", () => {
  localStoreContract({ it, expect }, async () => {
    const database = createTestDb(`jim-store-test-${crypto.randomUUID()}`);
    databases.push(database);
    return {
      store: dexieStore(database),
      getRow: (table, id) => database.table(table).get(id),
    };
  });

  it("is the same store for the same database", () => {
    const database = createTestDb(`jim-store-test-${crypto.randomUUID()}`);
    databases.push(database);
    expect(dexieStore(database)).toBe(dexieStore(database));
  });
});
