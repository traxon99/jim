import { dayKey, resolveCurrentRows } from "@jim/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type JimDatabase,
  type PainCheckinRow,
  type PersonalRecordRow,
  type SessionExerciseRow,
  type SessionRow,
  type SetRow,
  createTestDb,
} from "../../db/schema";
import { WorkoutEditError, loadWorkoutForEdit, saveWorkoutEdit } from "../edit-workout";

const USER = "11111111-1111-1111-1111-111111111111";
const T0 = new Date("2026-11-20T12:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const NOW = new Date("2026-11-28T12:00:00Z");

let testDb: JimDatabase;

function sessionRow(id: string, startedAt: Date, endedAt: Date | null): SessionRow {
  return {
    id,
    userId: USER,
    routineId: null,
    name: "Legs",
    startedAt,
    endedAt,
    notes: null,
    bodyweight: null,
    intensity: null,
    gymId: null,
    stravaPost: null,
    deviceId: "d",
    updatedAt: startedAt,
    deletedAt: null,
    serverSeq: 1,
  } as SessionRow;
}

function itemRow(id: string, sessionId: string): SessionExerciseRow {
  return {
    id,
    userId: USER,
    sessionId,
    exerciseId: "squat",
    position: 0,
    supersetGroup: null,
    notes: null,
    restSeconds: null,
    tempo: null,
    updatedAt: T0,
    deviceId: "d",
    deletedAt: null,
    serverSeq: 1,
  } as SessionExerciseRow;
}

function setRow(id: string, item: string, index: number, weight: number, when: Date): SetRow {
  return {
    id,
    userId: USER,
    sessionExerciseId: item,
    setIndex: index,
    kind: "working",
    weight: String(weight),
    reps: 5,
    durationSeconds: null,
    distance: null,
    rpe: null,
    rir: null,
    restSeconds: null,
    restTargetSeconds: null,
    workSeconds: null,
    completedAt: when,
    supersedesId: null,
    deletedAt: null,
    serverSeq: 1,
  };
}

function prRow(id: string, setId: string, achievedAt: Date): PersonalRecordRow {
  return {
    id,
    userId: USER,
    exerciseId: "squat",
    kind: "1rm",
    value: "253",
    setId,
    achievedAt,
    updatedAt: achievedAt,
    deviceId: "d",
    deletedAt: null,
    serverSeq: 1,
  };
}

beforeEach(async () => {
  testDb = createTestDb(`jim-edit-workout-test-${crypto.randomUUID()}`);
  await testDb.sessions.bulkAdd([
    sessionRow("s1", T0, at(50)),
    sessionRow("s2", at(3 * 24 * 60), at(3 * 24 * 60 + 50)),
  ]);
  await testDb.sessionExercises.bulkAdd([itemRow("se1", "s1"), itemRow("se2", "s2")]);
  await testDb.sets.bulkAdd([
    setRow("a1", "se1", 0, 225, at(5)),
    setRow("a2", "se1", 1, 225, at(8)),
    setRow("b1", "se2", 0, 220, at(3 * 24 * 60 + 5)),
  ]);
  await testDb.personalRecords.add(prRow("p1", "a1", at(5)));
  await testDb.painCheckins.add({
    id: "c1",
    userId: USER,
    injuryId: "knee",
    day: dayKey(T0),
    painLevel: 3,
    createdAt: T0,
    updatedAt: T0,
    deviceId: "d",
    deletedAt: null,
    serverSeq: 1,
  } as PainCheckinRow);
});

afterEach(async () => {
  await testDb.delete();
});

async function currentSets(item: string) {
  const rows = await testDb.sets.where("sessionExerciseId").equals(item).toArray();
  return resolveCurrentRows(rows).filter((row) => !row.deletedAt);
}

describe("saveWorkoutEdit (issue #882)", () => {
  it("supersedes edited sets, never changing a stored one, and moves the PR to a later set", async () => {
    const { draft, pain } = await loadWorkoutForEdit("s1", testDb);
    for (const set of draft.exercises[0]?.sets ?? []) set.weight = 205;
    const result = await saveWorkoutEdit("s1", draft, pain, testDb, NOW);

    expect(result.changed).toBe(true);
    expect((await testDb.sets.get("a1"))?.weight).toBe("225");
    expect((await currentSets("se1")).map((row) => row.weight)).toEqual(["205", "205"]);
    expect((await testDb.personalRecords.get("p1"))?.deletedAt).toEqual(NOW);
    const live = (await testDb.personalRecords.toArray()).filter((row) => !row.deletedAt);
    expect(live.some((row) => row.setId === "b1" && row.kind === "1rm")).toBe(true);
  });

  it("puts the workout back with Undo", async () => {
    const { draft, pain } = await loadWorkoutForEdit("s1", testDb);
    draft.exercises[0]?.sets.splice(0, 1);
    draft.name = "Squats";
    const result = await saveWorkoutEdit("s1", draft, pain, testDb, NOW);
    expect(await currentSets("se1")).toHaveLength(1);

    await saveWorkoutEdit("s1", result.undo, result.undoPain, testDb, NOW);
    const restored = await currentSets("se1");
    expect(restored.map((row) => [row.weight, row.completedAt])).toEqual([
      ["225", at(5)],
      ["225", at(8)],
    ]);
    expect((await testDb.sessions.get("s1"))?.name).toBe("Legs");
  });

  it("moves the day's pain check-in with the date", async () => {
    const { draft, pain } = await loadWorkoutForEdit("s1", testDb);
    const day = 24 * 60 * 60_000;
    draft.startedAt = new Date(T0.getTime() - day);
    draft.endedAt = new Date(at(50).getTime() - day);
    await saveWorkoutEdit("s1", draft, pain, testDb, NOW);
    const checkin = await testDb.painCheckins.get("c1");
    expect(checkin?.day).toBe(dayKey(draft.startedAt));
    expect((await currentSets("se1"))[0]?.completedAt).toEqual(new Date(at(5).getTime() - day));
  });

  it("writes nothing when the draft can't be saved", async () => {
    const { draft, pain } = await loadWorkoutForEdit("s1", testDb);
    draft.endedAt = new Date(NOW.getTime() + 60_000);
    await expect(saveWorkoutEdit("s1", draft, pain, testDb, NOW)).rejects.toBeInstanceOf(
      WorkoutEditError,
    );
    expect(await testDb.sets.count()).toBe(3);
    expect(await testDb.outbox.count()).toBe(0);
  });

  it("refuses a workout still in progress", async () => {
    await testDb.sessions.update("s2", { endedAt: null });
    const { draft, pain } = await loadWorkoutForEdit("s2", testDb);
    await expect(saveWorkoutEdit("s2", draft, pain, testDb, NOW)).rejects.toThrow(/Lift tab/);
  });
});
