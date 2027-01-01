import {
  DEFAULT_SETTINGS,
  type ExerciseRow,
  NO_PREVIOUS_SETS,
  type Progression,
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
  loadActiveWorkout,
  loadPreviousSets,
  planSets,
  planStrengthExercise,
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
const { loadProgression } = await import("../progression");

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

  /** The workout as the cards, the widgets and the Lock Screen plan it. */
  async function planned(
    session: SessionRow,
    progression = { dpr: null, snapshot: null } as Progression,
  ) {
    const workout = await loadActiveWorkout(store, session, progression);
    const [item] = workout.main;
    if (!item) throw new Error("no exercise");
    const exercise = workout.exercises.get(item.exerciseId);
    const { plan } = planStrengthExercise({
      session,
      item,
      exercise,
      target: workout.targets.get(item.exerciseId),
      starter: workout.starters.get(item.exerciseId),
      sets: workout.sets.get(item.id) ?? [],
      previousSets: workout.previous.get(item.exerciseId) ?? NO_PREVIOUS_SETS,
      settings: workout.settings,
      progression,
    });
    return { workout, plan, exercise };
  }

  it("plans starter sets for a lift never done, until it has a last time (issue #992)", async () => {
    await database.writeValue("settings", { defaultSetCount: 4 });
    const bare = { targetSets: null, targetRepsLow: null, targetWeight: null };
    const target = (await store.get("routineExercises", "re1")) as RoutineExerciseRow;
    await database.mergeRows("routineExercises", [{ ...target, ...bare } as never], () => true);

    const first = await start();
    const { workout, plan, exercise } = await planned(first.session);
    expect(workout.progress[0]?.targetSetCount).toBe(4);
    expect(plan.toLog).toHaveLength(4);
    expect(plan.targetText).toBe("4 × 10–15");
    expect(plan.valuesFor(0)).toMatchObject({ weight: null, reps: 15 });
    // A barbell or machine lift needs a weight (issue #985).
    expect(plan.problemWith(0, exercise)).toEqual({ field: "weight", message: "Enter a weight." });

    await first.log(0, 95, 10);
    await finalizeSession(store, first.session);
    const second = await start();
    expect((await planned(second.session)).workout.starters.size).toBe(0);
  });

  it("suggests weights the machine at the workout's gym has (issue #852)", async () => {
    const target = (await store.get("routineExercises", "re1")) as RoutineExerciseRow;
    const bench = (await store.get("exercises", "bench")) as ExerciseRow;
    const progressionRule = { type: "linear", increment: 5 };
    const ruled = { ...target, targetRepsHigh: 8, progressionRule };
    await database.mergeRows("routineExercises", [ruled as never], () => true);
    await database.mergeRows(
      "exercises",
      [{ ...bench, equipment: "machine" } as never],
      () => true,
    );
    await database.writeValue("settings", {
      machineSteps: { bench: { downtown: { start: 10, step: 15, units: "lb" } } },
    });
    const first = await start();
    for (const index of [0, 1, 2]) await first.log(index, 120, 8);
    await finalizeSession(store, { ...first.session, gymId: "downtown" });

    const { session } = await start();
    const progression = await loadProgression(database, new Date());
    const weightAt = async (gymId: string | null) =>
      (await planned({ ...session, gymId }, progression)).plan.valuesFor(0).weight;
    expect(await weightAt("campus")).toBe(125);
    // Downtown's pins go 10, 25 … 115, 130.
    expect(await weightAt("downtown")).toBe(130);
    // The app has no gym picker yet: no gym means where it was last done.
    expect(await weightAt(null)).toBe(130);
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
