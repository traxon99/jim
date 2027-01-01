import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SYNC_REQUEST_TIMEOUT_MS,
  type SyncContext,
  type SyncFailure,
  type SyncRow,
  createSyncStatusStore,
  runSyncCycle,
} from "..";
import { createMemoryStore } from "../testing";

const row = (id: string, updatedAt: string, name = id) => ({
  id,
  name,
  updatedAt,
  deviceId: "device-a",
});

/** A native-style client: absolute URLs, no attachments, no web globals. */
function client(answer: (url: string, init: RequestInit) => Promise<Response>) {
  const store = createMemoryStore();
  const status = createSyncStatusStore();
  const fetchMock = vi.fn(answer);
  const context: SyncContext = {
    store,
    status,
    fetch: fetchMock as unknown as typeof fetch,
    baseUrl: "https://jim.test",
    appVersion: "1.2.3",
  };
  return { store, status, fetchMock, context };
}

const json = (body: unknown) => new Response(JSON.stringify(body));
const queue = (store: SyncContext["store"], id: string) =>
  store.commit({ id, table: "routines", entity: { id: `r-${id}`, updatedAt: new Date() } });

afterEach(() => {
  vi.useRealTimers();
});

describe("runSyncCycle", () => {
  it("pushes, then pulls, against an absolute base URL", async () => {
    const { store, status, fetchMock, context } = client(async (url) =>
      url.endsWith("/push")
        ? json({ results: [{ id: "m1", status: "applied" }] })
        : json({ cursor: 5, changes: { routines: [row("r1", "2026-01-01T00:00:00.000Z")] } }),
    );
    await queue(store, "m1");

    await runSyncCycle(context);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://jim.test/api/sync/push",
      "https://jim.test/api/sync/pull?since=0",
    ]);
    expect(fetchMock.mock.calls[1]?.[1].headers).toEqual({ "x-jim-version": "1.2.3" });
    expect(status.get()).toEqual({ kind: "synced" });
    expect((await store.getMeta()).cursor).toBe(5);
    expect(store.rows("routines").find((r) => r.id === "r1")?.updatedAt).toEqual(
      new Date("2026-01-01T00:00:00.000Z"),
    );
  });

  it("keeps a newer local row, but always takes a pulled set", async () => {
    const { store, context } = client(async () =>
      json({
        cursor: 1,
        changes: {
          routines: [row("r1", "2026-01-01T00:00:00.000Z", "old")],
          sets: [{ id: "s1", reps: 8 }],
          scheduledWorkouts: [{ id: "x" }],
        },
      }),
    );
    const local = { ...row("r1", "", "new"), updatedAt: new Date("2026-02-01") } as SyncRow;
    await store.mergeRows("routines", [local], () => true);
    await store.mergeRows("sets", [{ id: "s1", reps: 5 }], () => true);

    await runSyncCycle(context);

    expect(store.rows("routines")[0]?.name).toBe("new");
    expect(store.rows("sets")[0]?.reps).toBe(8);
  });

  it("gives up on a request that hangs, and reports offline (#684)", async () => {
    vi.useFakeTimers();
    const { store, status, context } = client(
      (_url, init) =>
        new Promise((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    await queue(store, "m1");

    const cycle = runSyncCycle(context);
    await vi.advanceTimersByTimeAsync(SYNC_REQUEST_TIMEOUT_MS);
    await cycle;

    expect(status.get()).toEqual({ kind: "offline", count: 1 });
  });

  it("reports a server failure, but not a signed-out session", async () => {
    for (const [code, kind, reported] of [
      // The push and the pull after it; a signed-out push skips the pull.
      [500, "error", 2],
      [401, "signed-out", 0],
    ] as const) {
      const { store, status, context } = client(async () => new Response("", { status: code }));
      const failures: SyncFailure[] = [];
      context.onFailure = (failure) => failures.push(failure);
      await queue(store, "m1");

      await runSyncCycle(context);

      expect(status.get()).toEqual({ kind, count: 1 });
      expect(failures).toHaveLength(reported);
      expect((await store.readOutbox()).map((entry) => entry.id)).toEqual(["m1"]);
    }
  });

  it("counts attachments toward the status and survives one that fails", async () => {
    const { status, context } = client(async () => json({ cursor: 0, changes: {} }));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    context.attachments = {
      count: async () => ({ queued: 2, stuck: 0 }),
      upload: async () => {
        throw new Error("no storage");
      },
      download: async () => {},
    };

    await runSyncCycle(context);

    expect(status.get()).toEqual({ kind: "pending", count: 2 });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("calls fetch as a plain function, as a browser's own fetch requires", async () => {
    const { status, context } = client(async () => Response.json({ cursor: 0, changes: {} }));
    const answer = context.fetch;
    // window.fetch throws "Illegal invocation" when called as another object's method.
    context.fetch = function (this: unknown, ...args: Parameters<typeof fetch>) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return answer(...args);
    } as typeof fetch;
    await runSyncCycle(context);
    expect(status.get()).toEqual({ kind: "synced" });
  });
});
