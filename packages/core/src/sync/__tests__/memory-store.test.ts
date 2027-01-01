import { describe, expect, it } from "vitest";
import { createMemoryStore, localStoreContract } from "../testing";

describe("memory store", () => {
  localStoreContract({ it, expect }, async () => {
    const store = createMemoryStore();
    return {
      store,
      getRow: async (table, id) => store.rows(table).find((row) => row.id === id),
    };
  });
});
