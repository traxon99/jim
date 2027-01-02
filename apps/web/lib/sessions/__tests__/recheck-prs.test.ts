import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type JimDatabase,
  type PersonalRecordRow,
  type SessionExerciseRow,
  type SessionRow,
  type SetRow,
  createTestDb,
} from "../../db/schema";
import { PR_HEAL_INTERVAL_MS, healPersonalRecords } from "../recheck-prs";
import { completeSet, deleteSet, editSet, restoreSet, updateSetKind } from "../set-actions";

const USER = "11111111-1111-1111-1111-111111111111";
const T0 = new Date("2026-12-13T20:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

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
    exerciseId: "bss",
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

function setRow(id: string, weight: number, when: Date, extra: Partial<SetRow> = {}): SetRow {
  return {
    id,
    userId: USER,
    sessionExerciseId: "se1",
    setIndex: 0,
    kind: "working",
    weight: String(weight),
    reps: 8,
    durationSeconds: null,
    distance: null,
    rpe: null,
    rir: null,
    restSeconds: null,
    restTargetSeconds: null,
    workSeconds: null,
    calibration: false,
    completedAt: when,
    supersedesId: null,
    deletedAt: null,
    serverSeq: 1,
    ...extra,
  } as SetRow;
}

function prRow(id: string, setId: string, kind: PersonalRecordRow["kind"], value: number) {
  return {
    id,
    userId: USER,
    exerciseId: "bss",
    kind,
    value: String(value),
    setId,
    achievedAt: at(5),
    updatedAt: at(5),
    deviceId: "d",
    deletedAt: null,
    serverSeq: 1,
  } satisfies PersonalRecordRow;
}

async function livePrs() {
  return (await testDb.personalRecords.toArray())
    .filter((row) => !row.deletedAt)
    .map((row) => `${row.setId}:${row.kind}:${Number(row.value)}`)
    .sort();
}

beforeEach(async () => {
  testDb = createTestDb(`jim-recheck-prs-test-${crypto.randomUUID()}`);
  await testDb.exercises.add({
    id: "bss",
    name: "Bulgarian Split Squat",
    trackingType: "weight_reps",
  } as never);
  await testDb.sessions.add(sessionRow("s0", at(-7 * 24 * 60), at(-7 * 24 * 60 + 50)));
  await testDb.sessionExercises.add({ ...itemRow("se0", "s0") });
  await testDb.sets.add(
    setRow("old", 50, at(-7 * 24 * 60 + 5), { sessionExerciseId: "se0", reps: 10 }),
  );
});

afterEach(async () => {
  await testDb.delete();
});

describe("set actions re-check PRs (issue #1041)", () => {
  beforeEach(async () => {
    await testDb.sessions.add(sessionRow("s1", T0, null));
    await testDb.sessionExercises.add(itemRow("se1", "s1"));
  });

  async function logTypo() {
    const { set, prs } = await completeSet(
      {
        userId: USER,
        sessionExerciseId: "se1",
        exerciseId: "bss",
        setIndex: 0,
        kind: "working",
        weight: 6055,
        reps: 8,
      },
      testDb,
    );
    expect(prs.map((pr) => pr.kind).sort()).toEqual(["1rm", "volume", "weight"]);
    return set;
  }

  it("takes a typo's PRs away when the weight is fixed", async () => {
    const typo = await logTypo();
    const fixed = await editSet({ original: typo, weight: 45, reps: 8, kind: "working" }, testDb);
    // 45×8 beats nothing from last week's 50×10.
    expect(await livePrs()).toEqual([]);
    expect(fixed.supersedesId).toBe(typo.id);
  });

  it("moves a PR that still holds to the fixed set", async () => {
    const typo = await logTypo();
    const fixed = await editSet({ original: typo, weight: 60, reps: 8, kind: "working" }, testDb);
    expect(await livePrs()).toEqual([`${fixed.id}:1rm:76`, `${fixed.id}:weight:60`]);
  });

  it("drops PRs on delete, brings them back on undo, and drops them for a warm-up", async () => {
    const typo = await logTypo();
    const tombstone = await deleteSet(typo, testDb);
    expect(await livePrs()).toEqual([]);
    const restored = await restoreSet(tombstone, testDb);
    expect((await livePrs()).every((pr) => pr.startsWith(restored.id))).toBe(true);
    expect(await livePrs()).toHaveLength(3);
    await updateSetKind(restored, "warmup", testDb);
    expect(await livePrs()).toEqual([]);
  });
});

describe("healPersonalRecords (issue #1041)", () => {
  const NOW = new Date("2027-01-02T12:00:00Z");

  beforeEach(async () => {
    await testDb.sessions.add(sessionRow("s1", T0, at(50)));
    await testDb.sessionExercises.add(itemRow("se1", "s1"));
    // The 6055 typo, fixed to 60 by a superseding row, its PRs left behind.
    await testDb.sets.bulkAdd([
      setRow("typo", 6055, at(5)),
      setRow("fix", 60, at(5), { supersedesId: "typo" }),
    ]);
    await testDb.personalRecords.bulkAdd([
      prRow("p1", "typo", "1rm", 7669.67),
      prRow("p2", "typo", "weight", 6055),
      prRow("p3", "typo", "volume", 48440),
      prRow("p0", "old", "1rm", 66.67),
      prRow("p0w", "old", "weight", 50),
      prRow("p0v", "old", "volume", 500),
    ]);
  });

  it("retires PRs on sets that no longer stand and gives the fixed set its due", async () => {
    const result = await healPersonalRecords(testDb, NOW);
    expect(result).toEqual({ ran: true, retired: 3, added: 2 });
    expect(await livePrs()).toEqual([
      "fix:1rm:76",
      "fix:weight:60",
      "old:1rm:66.67",
      "old:volume:500",
      "old:weight:50",
    ]);
  });

  it("runs at most once a day and writes nothing the second time", async () => {
    await healPersonalRecords(testDb, NOW);
    expect((await healPersonalRecords(testDb, new Date(NOW.getTime() + 1000))).ran).toBe(false);
    const later = new Date(NOW.getTime() + PR_HEAL_INTERVAL_MS);
    expect(await healPersonalRecords(testDb, later)).toEqual({ ran: true, retired: 0, added: 0 });
  });

  it("retires a duplicate PR row", async () => {
    await healPersonalRecords(testDb, NOW);
    await testDb.personalRecords.add({ ...prRow("dup", "fix", "weight", 60), achievedAt: at(5) });
    const later = new Date(NOW.getTime() + PR_HEAL_INTERVAL_MS);
    expect(await healPersonalRecords(testDb, later)).toEqual({ ran: true, retired: 1, added: 0 });
  });

  it("waits while a workout is in progress", async () => {
    await testDb.sessions.add(sessionRow("live", NOW, null));
    expect((await healPersonalRecords(testDb, NOW)).ran).toBe(false);
    expect(await livePrs()).toContain("typo:1rm:7669.67");
  });
});
