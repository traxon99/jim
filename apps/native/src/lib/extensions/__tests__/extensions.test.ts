import {
  type InboxEntry,
  type SessionRow,
  type SetRow,
  type WidgetSnapshot,
  type WorkoutTables,
  completeSet,
  finalizeSession,
  resolveCurrentRows,
  startSessionFromRoutineId,
  uuidv7,
  widgetSnapshotSchema,
} from "@jim/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSqliteStore } from "../../db/sqlite-store";
import { driver } from "../../db/testing/node-driver";
import type { Rest } from "../../workout/rest-timer";

// The app's own opener needs the native module; these tests bring their own.
vi.mock("../../db", () => ({ openStore: () => Promise.reject(new Error("not in tests")) }));
vi.mock("../../db/use-live", () => ({ useLive: () => undefined }));
const { workoutStore } = await import("../../workout/store");
const { writeAccount } = await import("../../auth/account");
const { createSnapshotWriter } = await import("../snapshot-writer");
const { applyInbox } = await import("../inbox");

const USER = uuidv7();
const PUSH = uuidv7();
const BENCH = uuidv7();
const ROW = uuidv7();
const BASE = {
  userId: USER,
  deviceId: "server",
  deletedAt: null,
  serverSeq: 1,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

async function setup() {
  const database = await createSqliteStore(driver(), async () => "phone");
  const pulled = <K extends keyof WorkoutTables>(table: K, row: Partial<WorkoutTables[K]>) =>
    database.mergeRows(table, [{ ...BASE, ...row } as never], () => true);
  const lift = {
    category: "strength",
    trackingType: "weight_reps",
    aliases: [] as string[],
  } as const;
  await pulled("exercises", { ...lift, id: BENCH, name: "Bench Press", slug: "bench" });
  await pulled("exercises", { ...lift, id: ROW, name: "Row", slug: "row" });
  await pulled("routines", {
    id: PUSH,
    name: "Push Day",
    kind: "strength",
    iconColor: "blue",
    position: 0,
  });
  const target = { routineId: PUSH, targetSets: 2, targetRepsLow: 8, targetRestSeconds: 120 };
  await pulled("routineExercises", {
    ...target,
    id: uuidv7(),
    exerciseId: BENCH,
    position: 0,
    targetWeight: "135",
  });
  await pulled("routineExercises", {
    ...target,
    id: uuidv7(),
    exerciseId: ROW,
    position: 1,
    targetWeight: "95",
  });
  await writeAccount(database, { id: USER, email: "lifter@example.com" });

  const store = workoutStore(database);
  const saved: WidgetSnapshot[] = [];
  let rest: Rest | null = null;
  const writer = createSnapshotWriter({
    store: database,
    rest: () => rest,
    save: async (json) => void saved.push(widgetSnapshotSchema.parse(JSON.parse(json))),
  });
  database.subscribe((topics) => void writer.changed(topics));

  let file: string | null = null;
  const restTimer = { start: vi.fn(), skip: vi.fn() };
  return {
    database,
    store,
    writer,
    saved,
    restTimer,
    setRest: (next: Rest | null) => {
      rest = next;
    },
    snapshot: async () => {
      await writer.write();
      return saved.at(-1) as WidgetSnapshot;
    },
    inbox: () => file,
    send(...entries: object[]) {
      file = `${file ?? ""}${entries.map((entry) => `${JSON.stringify(entry)}\n`).join("")}`;
      return applyInbox({
        store: database,
        restTimer,
        files: {
          takeInbox: async () => file,
          finishInbox: async () => {
            file = null;
          },
        },
      });
    },
  };
}

const entry = (kind: InboxEntry["kind"], payload: object, createdAt = new Date()) => ({
  id: uuidv7(),
  kind,
  payload,
  createdAt: createdAt.toISOString(),
  source: "live-activity",
});

let app: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  app = await setup();
});

const liveSets = async () =>
  resolveCurrentRows(await app.store.all("sets")).filter((set) => !set.deletedAt);

async function start(): Promise<SessionRow> {
  const id = await startSessionFromRoutineId(app.store, USER, PUSH);
  return (await app.store.get("sessions", id)) as SessionRow;
}

describe("the snapshot of a workout", () => {
  it("follows the workout to its next set, and is gone once it ends", async () => {
    expect((await app.snapshot()).active).toBeNull();
    const session = await start();
    expect((await app.snapshot()).active).toMatchObject({
      sessionId: session.id,
      exercise: { name: "Bench Press", position: 1, count: 2, loggedSets: 0, targetSets: 2 },
      next: { setIndex: 0, label: "1", weight: 135, reps: 8, kind: "working" },
    });

    await app.send(entry("log_prefilled_set", (await app.snapshot()).active?.next ?? {}));
    expect((await app.snapshot()).active).toMatchObject({
      exercise: { name: "Bench Press", loggedSets: 1 },
      next: { setIndex: 1, label: "2" },
    });
    await app.send(entry("log_prefilled_set", (await app.snapshot()).active?.next ?? {}));
    expect((await app.snapshot()).active?.exercise?.name).toBe("Row");

    await finalizeSession(app.store, session);
    expect((await app.snapshot()).active).toBeNull();
  });

  it("gives the end of this workout's rest, and none that's over", async () => {
    const session = await start();
    const endsAt = new Date(Date.now() + 60_000);
    app.setRest({ sessionId: session.id, endsAt });
    expect((await app.snapshot()).active?.restEndsAt).toBe(endsAt.toISOString());
    app.setRest({ sessionId: session.id, endsAt: new Date(Date.now() - 1000) });
    expect((await app.snapshot()).active?.restEndsAt).toBeNull();
  });

  it("writes only when it says something new", async () => {
    await app.writer.write();
    await app.writer.write();
    expect(app.saved).toHaveLength(1);
  });

  it("counts new sets into the 1RMs when the app is left", async () => {
    const session = await start();
    expect((await app.snapshot()).e1rmByLift).toEqual([]);
    const [item] = await app.store.where("sessionExercises", "sessionId", [session.id]);
    await completeSet(app.store, {
      userId: USER,
      sessionExerciseId: item?.id ?? "",
      exerciseId: item?.exerciseId ?? "",
      setIndex: 0,
      kind: "working",
      weight: 200,
      reps: 5,
    });
    expect((await app.snapshot()).e1rmByLift).toEqual([]);
    app.writer.settle();
    expect((await app.snapshot()).e1rmByLift).toHaveLength(1);
  });

  it("is emptied by signing out", async () => {
    await start();
    expect((await app.snapshot()).routines).toHaveLength(1);
    await app.database.clear();
    expect(await app.snapshot()).toMatchObject({ signedIn: false, active: null, routines: [] });
  });
});

describe("the inbox", () => {
  it("logs a set as the app's own ✓ does, once, dated to the tap", async () => {
    await start();
    const next = (await app.snapshot()).active?.next;
    const tappedAt = new Date(Date.now() - 30_000);
    const tap = entry("log_prefilled_set", next ?? {}, tappedAt);
    expect(await app.send(tap, tap)).toBe(1);
    expect(await app.send(tap)).toBe(0);

    const sets = await liveSets();
    expect(sets).toMatchObject([{ id: tap.id, setIndex: 0, weight: "135", reps: 8 }]);
    expect(sets[0]?.completedAt).toEqual(tappedAt);
    expect((await app.store.all("personalRecords")).length).toBeGreaterThan(0);
    expect(app.restTimer.start).toHaveBeenCalledTimes(1);
    expect(app.restTimer.start.mock.calls[0]?.slice(1)).toEqual([120, tappedAt]);
    expect(app.inbox()).toBeNull();
  });

  it("leaves a set already logged in the app alone", async () => {
    const session = await start();
    const next = (await app.snapshot()).active?.next;
    const [item] = await app.store.where("sessionExercises", "sessionId", [session.id]);
    await completeSet(app.store, {
      userId: USER,
      sessionExerciseId: item?.id ?? "",
      exerciseId: BENCH,
      setIndex: 0,
      kind: "working",
      weight: 145,
      reps: 6,
    });
    await app.send(entry("log_prefilled_set", next ?? {}));
    expect((await liveSets()).map((set: SetRow) => set.weight)).toEqual(["145"]);
  });

  it("logs a weigh-in and a sick day once each", async () => {
    const measuredAt = new Date().toISOString();
    const weighIn = entry("log_body_measurement", {
      kind: "bodyweight",
      value: 181.5,
      unit: "lb",
      measuredAt,
    });
    const sick = entry("mark_sick_day", { day: "2026-07-15" });
    const unborn = entry("mark_sick_day", { day: "2999-01-01" });
    await app.send(weighIn, sick, weighIn, sick, unborn);
    expect(await app.store.all("bodyMeasurements")).toMatchObject([
      { userId: USER, kind: "bodyweight", value: "181.5", unit: "lb" },
    ]);
    expect(await app.store.all("sickDays")).toMatchObject([{ userId: USER, day: "2026-07-15" }]);
    const { bodyweight } = await app.snapshot();
    expect(bodyweight?.latest.value).toBe(181.5);
  });

  it("throws away what was left for an account that signed out", async () => {
    await app.database.clear();
    expect(await app.send(entry("mark_sick_day", { day: "2026-07-15" }))).toBe(0);
    expect(app.inbox()).toBeNull();
    expect(await app.store.all("sickDays")).toEqual([]);
  });
});
