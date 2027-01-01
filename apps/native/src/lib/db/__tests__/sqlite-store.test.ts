import { SYNC_TABLES, type SyncContext, createSyncStatusStore, runSyncCycle } from "@jim/core";
import { localStoreContract } from "@jim/core/sync-testing";
import { describe, expect, it, vi } from "vitest";
import { type StoreTopic, createSqliteStore } from "../sqlite-store";
import { DatabaseSync, driver } from "../testing/node-driver";

const open = (sql = driver()) => createSqliteStore(sql, async () => crypto.randomUUID());
const routine = (id: string) => ({ id, name: id, updatedAt: new Date("2026-01-01T00:00:00Z") });
const add = (id: string) => ({ id: `m-${id}`, table: "routines" as const, entity: routine(id) });

describe("SQLite store", () => {
  localStoreContract({ it, expect }, async () => {
    const store = await open();
    return { store, getRow: store.get };
  });

  it("has a table for every synced one", async () => {
    const store = await open();
    for (const table of SYNC_TABLES) expect(await store.all(table), table).toEqual([]);
  });

  it("keeps rows, the outbox and the device id across a relaunch", async () => {
    const database = new DatabaseSync(":memory:");
    const before = await open(driver(database));
    await before.commit(add("r1"));
    const { deviceId } = await before.getMeta();

    const after = await open(driver(database));
    expect(await after.get("routines", "r1")).toEqual(routine("r1"));
    expect(await after.readOutbox()).toHaveLength(1);
    expect((await after.getMeta()).deviceId).toBe(deviceId);
  });

  it("keeps a column this build doesn't know", async () => {
    const store = await open();
    await store.mergeRows("routines", [{ ...routine("r1"), fromTheFuture: "é1.50" }], () => true);
    expect((await store.get("routines", "r1"))?.fromTheFuture).toBe("é1.50");
  });

  it("runs overlapping writes one at a time, and a failed one leaves nothing behind", async () => {
    const store = await open();
    const results = await Promise.allSettled([
      store.commit(add("r1")),
      // The same mutation id again: the outbox refuses it, so its row must go too.
      store.commit({ ...add("r2"), id: "m-r1" }),
      store.commit(add("r3")),
      store.getMeta(),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
    const stored = await store.all<{ id: string }>("routines");
    expect(stored.map((row) => row.id)).toEqual(["r1", "r3"]);
  });

  it("gives one device id to callers racing for the first", async () => {
    const store = await open();
    const [a, b] = await Promise.all([store.getMeta(), store.getMeta()]);
    expect(a.deviceId).toBe(b.deviceId);
  });

  it("tells subscribers what changed, once it's committed", async () => {
    const store = await open();
    const heard: StoreTopic[][] = [];
    const stop = store.subscribe((topics) => heard.push([...topics]));
    await store.commit(add("r1"));
    await store.commit({ ...add("r2"), id: "m-r1" }).catch(() => {});
    stop();
    await store.commit(add("r3"));
    expect(heard).toEqual([["routines", "outbox"]]);
  });

  it("clears the account's data, the cursor and the values", async () => {
    const store = await open();
    await store.commit(add("r1"));
    await store.setCursor(9, store.schemaVersion);
    await store.writeValue("settings", { units: "kg" });
    await store.clear();
    expect(await store.all("routines")).toEqual([]);
    expect(await store.readOutbox()).toEqual([]);
    expect(await store.readValue("settings")).toBeNull();
    expect((await store.getMeta()).cursor).toBe(0);
  });

  it("runs a whole sync cycle", async () => {
    const store = await open();
    await store.commit(add("r1"));
    const fetchMock = vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/push")
          ? { results: [{ id: "m-r1", status: "applied" }] }
          : { cursor: 3, changes: { sets: [{ id: "s1", completedAt: "2026-01-02T00:00:00Z" }] } },
      ),
    );
    const status = createSyncStatusStore();
    const context: SyncContext = {
      store,
      status,
      fetch: fetchMock as unknown as typeof fetch,
      baseUrl: "https://jim.test",
      appVersion: "test",
    };
    await runSyncCycle(context);
    expect(status.get()).toEqual({ kind: "synced" });
    expect((await store.get("sets", "s1"))?.completedAt).toEqual(new Date("2026-01-02T00:00:00Z"));
    expect((await store.getMeta()).cursor).toBe(3);
  });

  it("finds rows by parent id, and says so for a field with no index", async () => {
    const store = await open();
    const item = (id: string, sessionId: string) => ({
      id: `m-${id}`,
      table: "sessionExercises" as const,
      entity: { id, sessionId, exerciseId: "e1" },
    });
    await store.commit(item("a", "s1"));
    await store.commit(item("b", "s2"));
    await store.commit(item("c", "s3"));
    const found = await store.where<{ id: string }>("sessionExercises", "sessionId", ["s1", "s3"]);
    expect(found.map((row) => row.id).sort()).toEqual(["a", "c"]);
    expect(await store.where("sessionExercises", "sessionId", [])).toEqual([]);
    await expect(store.where("sessions", "routineId", ["r1"])).rejects.toThrow("isn't indexed");
  });

  it("only announces a device-local value that changed", async () => {
    const store = await open();
    const seen: StoreTopic[] = [];
    store.subscribe((topics) => seen.push(...topics));
    await store.writeValue("settings", { units: "lb" });
    await store.writeValue("settings", { units: "lb" });
    await store.writeValue("settings", { units: "kg" });
    expect(seen).toEqual(["kv:settings", "kv:settings"]);
  });
});
