import { CARDIO_STARTS, resolveCurrentRows } from "@jim/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ExerciseRow, type JimDatabase, createTestDb } from "../../db/schema";
import { buildSessionCardio } from "../../history/session-cardio";
import { autoEndIdleWorkouts } from "../../sessions/workout-idle";
import { getDeviceId } from "../../sync/engine";
import { logFinishedRounds, logLiveCardio } from "../finish-cardio";
import { getLiveCardio, setLiveCardio, updateLiveCardio } from "../live-store";
import { startCardioSession } from "../start-cardio";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const T0 = new Date("2027-01-02T13:12:00Z");

let testDb: JimDatabase;
const store = new Map<string, string>();

const exercise = (slug: string, name: string, trackingType: ExerciseRow["trackingType"]) =>
  ({
    id: slug,
    slug,
    name,
    trackingType,
    category: "cardio",
    ownerId: null,
    isArchived: false,
    primaryMuscles: [],
  }) as unknown as ExerciseRow;

beforeEach(async () => {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  testDb = createTestDb(`jim-live-cardio-${crypto.randomUUID()}`);
  await testDb.exercises.bulkPut([
    exercise("cardio-running-outdoor", "Running (Outdoor)", "distance_time"),
    exercise("running-treadmill", "Running, Treadmill", "distance_time"),
    exercise("cardio-boxing-bag", "Boxing (Bag)", "time"),
  ]);
});

afterEach(async () => {
  setLiveCardio(null);
  store.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await testDb.delete();
});

const sport = (kind: string) => {
  const found = CARDIO_STARTS.find((start) => start.kind === kind);
  if (!found) throw new Error(kind);
  return found;
};

async function start(kind: string, options: { indoors?: boolean } = {}) {
  const sessionId = await startCardioSession(
    {
      userId: USER_ID,
      sport: sport(kind),
      indoors: options.indoors ?? false,
      unit: "mi",
      rounds: kind === "boxing" ? { count: 3, roundSeconds: 180, restSeconds: 60 } : null,
    },
    testDb,
  );
  const live = getLiveCardio();
  if (!live) throw new Error("nothing running");
  return { sessionId, live };
}

const sets = async () =>
  resolveCurrentRows(await testDb.sets.toArray())
    .filter((set) => !set.deletedAt)
    .sort((a, b) => a.setIndex - b.setIndex);

const later = (seconds: number) => T0.getTime() + seconds * 1000;

describe("live cardio (issue #1040)", () => {
  it("starts a named workout that is already running, and survives a reload", async () => {
    const { sessionId, live } = await start("run");
    expect((await testDb.sessions.get(sessionId))?.name).toBe("Run");
    expect(live).toMatchObject({ kind: "run", gps: "on", full: true, exerciseId: live.exerciseId });
    expect(JSON.parse(store.get("jim:live-cardio") ?? "null")).toEqual(live);
  });

  it("logs GPS distance with its splits, once", async () => {
    const { live } = await start("run");
    const ran = { ...live, meters: 1609.344 * 2.5, splits: [540, 530] };
    await logLiveCardio(USER_ID, ran, later(1330), testDb);
    // A finish that failed after saving is tried again.
    await logLiveCardio(USER_ID, ran, later(1340), testDb);
    const logged = await sets();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      distance: "2.5",
      durationSeconds: 1330,
      splitSeconds: [540, 530],
    });
  });

  it("has no GPS on a treadmill and logs the distance typed in", async () => {
    await start("run", { indoors: true });
    updateLiveCardio((state) => ({ ...state, typedDistance: "3.1" }));
    const live = getLiveCardio();
    expect(live).toMatchObject({ gps: "off", exerciseId: "running-treadmill" });
    if (live) await logLiveCardio(USER_ID, live, later(1500), testDb);
    expect((await sets())[0]).toMatchObject({ distance: "3.1", durationSeconds: 1500 });
  });

  it("logs each round once, catching up after a sleep, and a cut-short last one", async () => {
    const { live } = await start("boxing");
    await Promise.all([
      logFinishedRounds(USER_ID, live, later(185), testDb),
      logFinishedRounds(USER_ID, live, later(185), testDb),
    ]);
    expect((await sets()).map((set) => set.durationSeconds)).toEqual([180]);
    // Two rounds in, then 45 seconds of the third.
    await logLiveCardio(USER_ID, live, later(480 + 45), testDb);
    expect((await sets()).map((set) => set.durationSeconds)).toEqual([180, 180, 45]);
  });

  it("dates rounds that finished while the phone slept to when they ended", async () => {
    const { live } = await start("boxing");
    const ended = await logLiveCardio(USER_ID, live, later(3600), testDb);
    expect(ended.getTime()).toBe(later(660));
    expect(await sets()).toHaveLength(3);
  });

  it("keeps auto-end away from a long run, until it's forgotten", async () => {
    const { sessionId } = await start("run");
    const deviceId = await getDeviceId(testDb);
    const offline = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    vi.setSystemTime(later(3 * 3600));
    expect(await autoEndIdleWorkouts(deviceId, 60, testDb, offline)).toBe(0);
    vi.setSystemTime(later(13 * 3600));
    expect(await autoEndIdleWorkouts(deviceId, 60, testDb, offline)).toBe(1);
    expect((await testDb.sessions.get(sessionId))?.deletedAt).not.toBeNull();
  });
});

describe("buildSessionCardio", () => {
  it("sums a workout's cardio, counts its records and spots lifting", async () => {
    const first = await start("run");
    await logLiveCardio(USER_ID, { ...first.live, meters: 1609.344 }, later(600), testDb);
    vi.setSystemTime(later(86_400));
    const second = await start("run");
    await logLiveCardio(
      USER_ID,
      { ...second.live, meters: 1609.344 * 2 },
      later(86_400 + 1100),
      testDb,
    );
    const build = async () =>
      buildSessionCardio(
        await testDb.sessions.toArray(),
        await testDb.sessionExercises.toArray(),
        await testDb.exercises.toArray(),
        await testDb.sets.toArray(),
        "mi",
      );
    const cardio = await build();
    expect(cardio.get(first.sessionId)).toMatchObject({ only: true, records: 0 });
    // Longest run and fastest pace.
    expect(cardio.get(second.sessionId)).toMatchObject({
      only: true,
      records: 2,
      summary: { kind: "run", distance: 2, hero: { value: "2", unit: "mi" } },
    });

    await testDb.exercises.put({
      ...exercise("bench", "Bench Press", "weight_reps"),
      category: "strength",
    });
    const item = await testDb.sessionExercises.get(second.live.sessionExerciseId);
    const [set] = await sets();
    if (!item || !set) throw new Error("missing rows");
    await testDb.sessionExercises.put({ ...item, id: "lift", exerciseId: "bench" });
    await testDb.sets.put({ ...set, id: "lift-set", sessionExerciseId: "lift", reps: 5 });
    expect((await build()).get(second.sessionId)?.only).toBe(false);
  });
});
