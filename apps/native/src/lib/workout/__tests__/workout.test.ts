import {
  DEFAULT_SETTINGS,
  NO_PREVIOUS_SETS,
  type RoutineExerciseRow,
  type SessionRow,
  type SetRow,
  type WorkoutStore,
  type WorkoutTables,
  autoEndIdleWorkouts,
  completeSet,
  deleteSet,
  editSet,
  finalizeSession,
  loadPreviousSets,
  planSets,
  resolveCurrentRows,
  restoreSet,
  startSessionFromRoutineId,
} from "@jim/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSqliteStore } from "../../db/sqlite-store";
import { driver } from "../../db/testing/node-driver";

// The app's own opener needs the native module; these tests bring their own.
vi.mock("../../db", () => ({ openStore: () => Promise.reject(new Error("not in tests")) }));
vi.mock("../../db/use-live", () => ({ useLive: () => undefined }));
const { workoutStore } = await import("../store");

const USER = "u1";
const BASE = {
  userId: USER,
  deviceId: "server",
  deletedAt: null,
  serverSeq: 1,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

/** A finished pull: rows on this phone that it has nothing to push for. */
async function setup() {
  const database = await createSqliteStore(driver(), async () => "phone");
  const pulled = <K extends keyof WorkoutTables>(table: K, row: Partial<WorkoutTables[K]>) =>
    database.mergeRows(table, [{ ...BASE, ...row } as never], () => true);
  await pulled("exercises", {
    id: "bench",
    name: "Bench Press",
    slug: "bench",
    category: "strength",
    trackingType: "weight_reps",
  });
  await pulled("routines", { id: "push", name: "Push Day", kind: "strength" });
  await pulled("routineExercises", {
    id: "re1",
    routineId: "push",
    exerciseId: "bench",
    position: 0,
    targetSets: 3,
    targetRepsLow: 8,
    targetWeight: "135",
  });
  return { database, store: workoutStore(database) };
}

const liveSets = async (store: WorkoutStore) =>
  resolveCurrentRows(await store.all("sets")).filter((set) => !set.deletedAt);

describe("a workout on SQLite", () => {
  let database: Awaited<ReturnType<typeof setup>>["database"];
  let store: WorkoutStore;
  beforeEach(async () => {
    ({ database, store } = await setup());
  });

  async function start() {
    const id = await startSessionFromRoutineId(store, USER, "push");
    const session = (await store.get("sessions", id)) as SessionRow;
    const [item] = await store.where("sessionExercises", "sessionId", [id]);
    if (!item) throw new Error("no exercise");
    const log = (setIndex: number, weight: number, reps: number) =>
      completeSet(store, {
        userId: USER,
        sessionExerciseId: item.id,
        exerciseId: "bench",
        setIndex,
        kind: "working",
        weight,
        reps,
      });
    return { session, item, log };
  }

  it("logs with nothing but the phone, each change queued to push", async () => {
    const { session, log } = await start();
    const { prs } = await log(0, 135, 8);
    expect(prs.length).toBeGreaterThan(0);
    expect(await finalizeSession(store, session)).toEqual({ cancelled: false });

    const queued = (await database.readOutbox()).map((entry) => entry.table);
    expect(queued.slice(0, 3)).toEqual(["sessions", "sessionExercises", "sets"]);
    expect(queued.at(-1)).toBe("sessions");
    const saved = await store.get("sessions", session.id);
    expect(saved?.endedAt).toBeInstanceOf(Date);
    expect(saved?.deviceId).toBe("phone");
  });

  it("prefills from the routine, then from last time", async () => {
    const target = (await store.get("routineExercises", "re1")) as RoutineExerciseRow;
    const plan = (
      sets: SetRow[],
      previousSets = NO_PREVIOUS_SETS,
      item = { warmupSets: null, addedSets: null, skippedSetIndices: null },
    ) =>
      planSets({
        sets,
        drafts: new Map(),
        previousSets,
        item,
        target,
        settings: DEFAULT_SETTINGS,
        dpr: null,
        rule: null,
        volumeSets: null,
      });
    expect(plan([]).valuesFor(0)).toMatchObject({ weight: 135, reps: 8 });

    const first = await start();
    await first.log(0, 140, 7);
    await first.log(1, 145, 6);
    await finalizeSession(store, first.session);

    const second = await start();
    const previous = await loadPreviousSets(store, "bench", second.session.id);
    const next = plan([], previous);
    expect(next.toLog).toEqual([0, 1, 2]);
    expect(next.valuesFor(1)).toMatchObject({ weight: 145, reps: 6 });
  });

  it("keeps every version of a set that's edited, unlogged and brought back", async () => {
    const { log } = await start();
    const { set } = await log(0, 135, 8);
    const edited = await editSet(store, {
      original: set,
      weight: 140,
      reps: 8,
      kind: "working",
    });
    const tombstone = await deleteSet(store, edited);
    expect(await liveSets(store)).toEqual([]);
    await restoreSet(store, tombstone);
    expect(await liveSets(store)).toMatchObject([{ weight: "140", reps: 8 }]);
    expect(await store.all("sets")).toHaveLength(4);
  });

  it("cancels a workout with nothing logged instead of keeping it", async () => {
    const { session } = await start();
    expect(await finalizeSession(store, session)).toEqual({ cancelled: true });
    expect((await store.get("sessions", session.id))?.deletedAt).toBeInstanceOf(Date);
  });

  it("ends only this phone's idle workout, dated to its last set", async () => {
    const { session, log } = await start();
    const { set } = await log(0, 135, 8);
    await database.mergeRows(
      "sessions",
      [{ ...session, id: "other", deviceId: "ipad" } as never],
      () => true,
    );
    const later = (minutes: number) => new Date(set.completedAt.getTime() + minutes * 60_000);

    expect(await autoEndIdleWorkouts(store, "phone", 60, later(59))).toBe(0);
    expect(await autoEndIdleWorkouts(store, "phone", 60, later(61))).toBe(1);
    const ended = (await store.get("sessions", session.id))?.endedAt;
    expect(ended?.getTime()).toBeGreaterThanOrEqual(set.completedAt.getTime());
    expect(ended?.getTime()).toBeLessThan(later(1).getTime());
    expect((await store.get("sessions", "other"))?.endedAt).toBeNull();
  });
});
