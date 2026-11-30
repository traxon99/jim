import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type PartnerSetOnLift,
  cleanPartnerName,
  loadPartnerHistory,
  logPartnerSet,
  partnerLastTimes,
  partnerSetsBySection,
  recentPartnerNames,
  setSessionPartner,
  unlogPartnerSet,
} from "..";
import {
  type JimDatabase,
  type PartnerSetRow,
  type SessionRow,
  createTestDb,
} from "../../db/schema";

const USER_ID = "11111111-1111-1111-1111-111111111111";

let testDb: JimDatabase;

beforeEach(() => {
  testDb = createTestDb(`jim-partner-test-${crypto.randomUUID()}`);
});

afterEach(async () => {
  await testDb.delete();
});

function session(): SessionRow {
  const now = new Date("2026-11-29T18:00:00Z");
  return {
    id: "s1",
    userId: USER_ID,
    routineId: null,
    name: "Push Day",
    startedAt: now,
    endedAt: null,
    notes: null,
    bodyweight: null,
    intensity: null,
    deviceId: "d",
    updatedAt: now,
    deletedAt: null,
    serverSeq: 0,
  };
}

function row(patch: Partial<PartnerSetOnLift>): PartnerSetOnLift {
  const at = patch.completedAt ?? new Date("2026-11-20T18:00:00Z");
  return {
    id: crypto.randomUUID(),
    userId: USER_ID,
    sessionId: "old",
    sessionExerciseId: "se-old",
    exerciseId: "bench",
    partnerName: "Sarah",
    setIndex: 0,
    weight: "95",
    reps: 10,
    completedAt: at,
    createdAt: at,
    updatedAt: at,
    deviceId: "d",
    deletedAt: null,
    serverSeq: 0,
    ...patch,
  };
}

describe("cleanPartnerName", () => {
  it("trims, collapses spaces and drops an empty name", () => {
    expect(cleanPartnerName("  Sarah   Lee ")).toBe("Sarah Lee");
    expect(cleanPartnerName("   ")).toBeNull();
    expect(cleanPartnerName(null)).toBeNull();
  });
});

describe("setSessionPartner", () => {
  it("writes the partner onto the session through the outbox, and clears it", async () => {
    const withPartner = await setSessionPartner(session(), " Sarah ", testDb);
    expect(withPartner.partnerName).toBe("Sarah");
    const cleared = await setSessionPartner(withPartner, null, testDb);
    expect(cleared.partnerName).toBeNull();
    const outbox = await testDb.outbox.toArray();
    expect(outbox.map((entry) => entry.table)).toEqual(["sessions", "sessions"]);
  });

  it("writes nothing when the partner doesn't change", async () => {
    const withPartner = await setSessionPartner(session(), "Sarah", testDb);
    await setSessionPartner(withPartner, "Sarah", testDb);
    expect(await testDb.outbox.count()).toBe(1);
  });
});

describe("logPartnerSet and unlogPartnerSet", () => {
  it("logs into partnerSets, never sets, and undoes with a tombstone", async () => {
    const logged = await logPartnerSet(
      {
        userId: USER_ID,
        sessionId: "s1",
        sessionExerciseId: "se1",
        partnerName: "Sarah",
        setIndex: 0,
        weight: 100,
        reps: 10,
      },
      testDb,
    );
    expect(logged).toMatchObject({ weight: "100", reps: 10, deletedAt: null });
    expect(await testDb.sets.count()).toBe(0);
    await unlogPartnerSet(logged, testDb);
    const stored = await testDb.partnerSets.get(logged.id);
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    const outbox = await testDb.outbox.toArray();
    expect(outbox.map((entry) => entry.table)).toEqual(["partnerSets", "partnerSets"]);
  });

  it("refuses a set without a partner", async () => {
    await expect(
      logPartnerSet(
        {
          userId: USER_ID,
          sessionId: "s1",
          sessionExerciseId: "se1",
          partnerName: " ",
          setIndex: 0,
          weight: 100,
          reps: 10,
        },
        testDb,
      ),
    ).rejects.toThrow(/partner/);
  });
});

describe("partnerSetsBySection", () => {
  it("groups live sets by session exercise in set order", () => {
    const map = partnerSetsBySection([
      row({ sessionExerciseId: "a", setIndex: 1 }),
      row({ sessionExerciseId: "a", setIndex: 0 }),
      row({ sessionExerciseId: "a", setIndex: 2, deletedAt: new Date() }),
      row({ sessionExerciseId: "b" }),
    ]);
    expect(map.get("a")?.map((r) => r.setIndex)).toEqual([0, 1]);
    expect(map.get("b")).toHaveLength(1);
  });
});

describe("partnerLastTimes", () => {
  it("takes the partner's most recent other workout per lift, matching names loosely", () => {
    const older = new Date("2026-11-10T18:00:00Z");
    const newer = new Date("2026-11-20T18:00:00Z");
    const map = partnerLastTimes(
      [
        row({ sessionId: "w1", completedAt: older, weight: "90" }),
        row({ sessionId: "w2", completedAt: newer, setIndex: 1, reps: 9, partnerName: "sarah" }),
        row({ sessionId: "w2", completedAt: newer, setIndex: 0 }),
        row({ sessionId: "now", completedAt: new Date("2026-11-29T18:00:00Z"), weight: "100" }),
        row({ sessionId: "w3", completedAt: newer, partnerName: "Mike", weight: "225" }),
      ],
      "Sarah",
      "now",
    );
    expect(map.get("bench")?.map((r) => [r.weight, r.reps])).toEqual([
      ["95", 10],
      ["95", 9],
    ]);
  });
});

describe("recentPartnerNames", () => {
  it("lists distinct names, most recent first", () => {
    expect(
      recentPartnerNames([
        row({ partnerName: "Mike", completedAt: new Date("2026-11-01T00:00:00Z") }),
        row({ partnerName: "sarah", completedAt: new Date("2026-11-02T00:00:00Z") }),
        row({ partnerName: "Sarah", completedAt: new Date("2026-11-03T00:00:00Z") }),
      ]),
    ).toEqual(["Sarah", "Mike"]);
  });
});

describe("loadPartnerHistory", () => {
  it("leaves out sets from deleted workouts and removed lifts, and follows the lift", async () => {
    const now = new Date("2026-11-29T18:00:00Z");
    const base = session();
    await testDb.sessions.bulkPut([
      { ...base, id: "kept" },
      { ...base, id: "gone", deletedAt: now },
    ]);
    const section = {
      sessionId: "kept",
      exerciseId: "bench",
      position: 0,
      supersetGroup: null,
      notes: null,
      stickyNote: null,
      restSeconds: null,
      warmupSets: 0,
      userId: USER_ID,
      deviceId: "d",
      updatedAt: now,
      deletedAt: null,
      serverSeq: 0,
    };
    await testDb.sessionExercises.bulkPut([
      { ...section, id: "se-kept", exerciseId: "incline" },
      { ...section, id: "se-removed", deletedAt: now },
      { ...section, id: "se-gone", sessionId: "gone" },
    ] as never);
    await testDb.partnerSets.bulkPut([
      row({ id: "a", sessionId: "kept", sessionExerciseId: "se-kept" }),
      row({ id: "b", sessionId: "kept", sessionExerciseId: "se-removed" }),
      row({ id: "c", sessionId: "gone", sessionExerciseId: "se-gone" }),
      row({ id: "d", sessionId: "kept", sessionExerciseId: "se-kept", deletedAt: now }),
    ]);
    const rows = await loadPartnerHistory(testDb);
    expect(rows.map((r) => [r.id, r.exerciseId])).toEqual([["a", "incline"]]);
  });
});
