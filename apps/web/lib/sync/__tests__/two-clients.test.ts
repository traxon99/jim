import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, type RoutineRow, createTestDb } from "@/lib/db/schema";
import { resetTestDb } from "@/lib/test/test-db";
import {
  type SyncContext,
  createSyncStatusStore,
  runSyncCycle as runCycle,
  uuidv7,
} from "@jim/core";
import { createMemoryStore } from "@jim/core/sync-testing";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runSyncCycle } from "../engine";

const USER_A = "11111111-1111-1111-1111-111111111111";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: USER_A } } }) },
  }),
}));

const { POST: push } = await import("../../../app/api/sync/push/route");
const { GET: pull } = await import("../../../app/api/sync/pull/route");

const routeHandlerFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input), "http://localhost");
  return url.pathname === "/api/sync/push"
    ? push(new Request(url, init))
    : pull(new Request(url, init));
};

function routine(id: string, name: string, updatedAt: string, deviceId: string): RoutineRow {
  return {
    id,
    userId: USER_A,
    name,
    notes: null,
    position: 0,
    folder: null,
    kind: "strength",
    warmupRoutineId: null,
    warmupMinutes: null,
    oneOff: false,
    oneOffExpiresAt: null,
    oneOffDay: null,
    iconShape: "square",
    iconColor: "blue",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date(updatedAt),
    deviceId,
    deletedAt: null,
    serverSeq: 0,
  };
}

// The PWA beside a second client on another store, as the native app is
// (ADR-031), both against the real routes and Postgres.
describe.skipIf(!process.env.TEST_DATABASE_URL)("two clients on one account", () => {
  let admin: postgres.Sql;
  let web: JimDatabase;
  let native: SyncContext & { store: ReturnType<typeof createMemoryStore> };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES (${USER_A}, 'a@example.com')`;
    await admin`INSERT INTO public.users (id, email) VALUES (${USER_A}, 'a@example.com')`;
  }, 30_000);

  afterAll(async () => {
    await admin.end();
  });

  beforeEach(() => {
    web = createTestDb(`jim-two-clients-${crypto.randomUUID()}`);
    native = {
      store: createMemoryStore(),
      status: createSyncStatusStore(),
      fetch: routeHandlerFetch,
      baseUrl: "http://localhost",
      appVersion: "native-test",
    };
  });

  afterEach(async () => {
    await web.delete();
  });

  const editOnNative = (row: RoutineRow) =>
    native.store.commit({ id: uuidv7(), table: "routines", entity: { ...row } });
  const nativeName = (id: string) => native.store.rows("routines").find((r) => r.id === id)?.name;

  it.each([
    ["web", "2026-02-02T00:00:00Z", "2026-02-01T00:00:00Z"],
    ["native", "2026-02-01T00:00:00Z", "2026-02-02T00:00:00Z"],
  ])("both keep the later edit when it was made on %s", async (winner, webAt, nativeAt) => {
    const id = uuidv7();
    await mutate("routines", routine(id, "web", webAt, "device-web"), web);
    await editOnNative(routine(id, "native", nativeAt, "device-native"));

    await runSyncCycle(web, routeHandlerFetch);
    await runCycle(native);
    await runSyncCycle(web, routeHandlerFetch);

    expect((await web.routines.get(id))?.name).toBe(winner);
    expect(nativeName(id)).toBe(winner);
    expect(await web.outbox.count()).toBe(0);
    expect(await native.store.readOutbox()).toEqual([]);
    const [stored] = await admin`SELECT name FROM routines WHERE id = ${id}`;
    expect(stored?.name).toBe(winner);
  });

  it("a batch replayed after its answer was lost writes nothing twice", async () => {
    const id = uuidv7();
    await editOnNative(routine(id, "once", "2026-02-01T00:00:00Z", "device-native"));
    const dropAnswer: typeof fetch = async (input, init) => {
      await routeHandlerFetch(input, init);
      throw new TypeError("Network request failed");
    };

    await runCycle({ ...native, fetch: dropAnswer });
    expect(native.status.get()).toEqual({ kind: "offline", count: 1 });
    const [first] = await admin`SELECT server_seq FROM routines WHERE id = ${id}`;

    await runCycle(native);
    expect(native.status.get()).toEqual({ kind: "synced" });
    const [second] = await admin`SELECT server_seq FROM routines WHERE id = ${id}`;
    expect(second?.server_seq).toBe(first?.server_seq);
  });
});
