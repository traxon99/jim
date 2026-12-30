import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type JimDatabase,
  type SessionExerciseRow,
  type SessionRow,
  type SetRow,
  createTestDb,
} from "../../db/schema";
import { exercisesWithoutHistory } from "../previous-set-lookup";

const T0 = new Date("2026-12-20T12:00:00Z");
const sync = { userId: "u", updatedAt: T0, deviceId: "d", deletedAt: null, serverSeq: 1 };

let testDb: JimDatabase;

async function addLift(sessionId: string, exerciseId: string, kind: "working" | "warmup" | null) {
  const id = `${sessionId}-${exerciseId}`;
  await testDb.sessionExercises.add({
    ...sync,
    id,
    sessionId,
    exerciseId,
    position: 0,
  } as SessionExerciseRow);
  if (!kind) return;
  await testDb.sets.add({
    ...sync,
    id: `${id}-set`,
    sessionExerciseId: id,
    setIndex: 0,
    kind,
    weight: "100",
    reps: 5,
    completedAt: T0,
  } as unknown as SetRow);
}

beforeEach(async () => {
  testDb = createTestDb("previous-set-lookup");
  await testDb.sessions.bulkAdd([
    { ...sync, id: "past", startedAt: T0 } as SessionRow,
    { ...sync, id: "skipped", startedAt: new Date("2026-12-27T12:00:00Z") } as SessionRow,
    { ...sync, id: "now", startedAt: new Date("2026-12-30T12:00:00Z") } as SessionRow,
  ]);
});

afterEach(async () => {
  await testDb.delete();
});

describe("exercisesWithoutHistory", () => {
  it("keeps only the lifts with no working sets from an earlier workout", async () => {
    await addLift("past", "squat", "working");
    await addLift("past", "row", "warmup");
    // Skipped last time, but done before that.
    await addLift("skipped", "squat", null);
    // Logging it today doesn't make it a lift with history.
    await addLift("now", "curl", "working");
    await addLift("now", "squat", null);

    const fresh = await exercisesWithoutHistory(["squat", "row", "curl", "press"], "now", testDb);
    expect([...fresh].sort()).toEqual(["curl", "press", "row"]);
  });
});
