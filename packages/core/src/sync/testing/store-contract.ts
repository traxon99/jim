import type { expect as vitestExpect, it as vitestIt } from "vitest";
import type { LocalStore, SyncRow } from "../store";
import type { Mutation, SyncTable } from "../types";

/** A fresh store under test, plus the one read the interface leaves to the platform. */
export interface StoreUnderTest {
  store: LocalStore;
  getRow(table: SyncTable, id: string): Promise<SyncRow | undefined>;
}

/**
 * What every `LocalStore` must do (ADR-031). Run it against each
 * implementation, inside a `describe`: the runner is passed in so the native
 * app's can be used too.
 */
export function localStoreContract(
  { it, expect }: { it: typeof vitestIt; expect: typeof vitestExpect },
  create: () => Promise<StoreUnderTest>,
): void {
  const at = new Date("2026-01-01T00:00:00.000Z");
  const row = (id: string, name = id): SyncRow => ({
    id,
    name,
    folder: null,
    updatedAt: at,
    deviceId: "device-a",
  });
  const mutation = (id: string, entity: SyncRow): Mutation => ({ id, table: "routines", entity });

  it("commits a row and its outbox entry together", async () => {
    const { store, getRow } = await create();
    await store.commit(mutation("m1", row("r1")));
    expect(await getRow("routines", "r1")).toEqual(row("r1"));
    expect(await store.readOutbox()).toMatchObject([mutation("m1", row("r1"))]);
  });

  it("keeps every mutation of a row, while the row holds the last", async () => {
    const { store, getRow } = await create();
    await store.commit(mutation("m1", row("r1", "first")));
    await store.commit(mutation("m2", row("r1", "second")));
    expect((await getRow("routines", "r1"))?.name).toBe("second");
    expect((await store.readOutbox()).map((entry) => entry.entity.name)).toEqual([
      "first",
      "second",
    ]);
  });

  it("reads the outbox in id order, not the order it was written", async () => {
    const { store } = await create();
    for (const id of ["m3", "m1", "m2"]) await store.commit(mutation(id, row(`r-${id}`)));
    expect((await store.readOutbox()).map((entry) => entry.id)).toEqual(["m1", "m2", "m3"]);
  });

  it("acks only the mutations named, leaving their rows", async () => {
    const { store, getRow } = await create();
    await store.commit(mutation("m1", row("r1")));
    await store.commit(mutation("m2", row("r2")));
    await store.ackOutbox(["m1", "unknown"]);
    await store.ackOutbox([]);
    expect((await store.readOutbox()).map((entry) => entry.id)).toEqual(["m2"]);
    expect(await getRow("routines", "r1")).toBeDefined();
  });

  it("counts a mutation as stuck once it has failed enough times", async () => {
    const { store } = await create();
    await store.commit(mutation("m1", row("r1")));
    await store.commit(mutation("m2", row("r2")));
    await store.recordRejections(["m1", "unknown"]);
    expect(await store.countOutbox(2)).toEqual({ queued: 2, stuck: 0 });
    await store.recordRejections(["m1"]);
    expect(await store.countOutbox(2)).toEqual({ queued: 2, stuck: 1 });
  });

  it("merges the pulled rows the rule accepts, without queueing them", async () => {
    const { store, getRow } = await create();
    await store.mergeRows("routines", [row("r1", "stored")], () => true);
    const seen: (string | undefined)[] = [];
    await store.mergeRows("routines", [row("r1", "refused"), row("r2", "new")], (_, existing) => {
      seen.push(existing?.name as string | undefined);
      return !existing;
    });
    expect(seen).toEqual(["stored", undefined]);
    expect((await getRow("routines", "r1"))?.name).toBe("stored");
    expect((await getRow("routines", "r2"))?.name).toBe("new");
    expect(await store.readOutbox()).toEqual([]);
  });

  it("shows the rule a row merged earlier in the same call", async () => {
    const { store, getRow } = await create();
    await store.mergeRows(
      "routines",
      [row("r1", "first"), row("r1", "second")],
      (_, existing) => !existing,
    );
    expect((await getRow("routines", "r1"))?.name).toBe("first");
  });

  it("gives dates back as dates, so last-write-wins can compare them", async () => {
    const { store } = await create();
    await store.mergeRows("routines", [row("r1")], () => true);
    let stored: SyncRow | undefined;
    await store.mergeRows("routines", [row("r1")], (_, existing) => {
      stored = existing;
      return false;
    });
    expect(stored?.updatedAt).toEqual(at);
  });

  it("ignores a table it doesn't have", async () => {
    const { store } = await create();
    await store.mergeRows("notATable" as SyncTable, [row("r1")], () => true);
  });

  it("starts at cursor 0 and keeps its device id when the cursor moves", async () => {
    const { store } = await create();
    const first = await store.getMeta();
    expect(first.cursor).toBe(0);
    expect(first.schemaVersion).toBe(store.schemaVersion);
    expect(first.deviceId).toBeTruthy();
    await store.setCursor(42, store.schemaVersion);
    expect(await store.getMeta()).toEqual({ ...first, cursor: 42 });
  });
}
