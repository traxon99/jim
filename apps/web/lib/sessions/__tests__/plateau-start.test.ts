import { startSessionFromRoutine } from "@/lib/sessions/start-session";
import { DEFAULT_SETTINGS } from "@/lib/settings/defaults";
import { dayKey } from "@jim/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type JimDatabase, type RoutineExerciseRow, createTestDb } from "../../db/schema";

const USER_ID = "11111111-1111-1111-1111-111111111111";

let testDb: JimDatabase;

beforeEach(() => {
  testDb = createTestDb(`jim-plateau-start-${crypto.randomUUID()}`);
});

afterEach(async () => {
  await testDb.delete();
});

const item = (exerciseId: string, position: number, tempo: string | null = null) =>
  ({
    id: `item-${exerciseId}`,
    routineId: "push",
    exerciseId,
    position,
    supersetGroup: null,
    tempo,
    deletedAt: null,
  }) as RoutineExerciseRow;

async function start(dprEnabled: boolean) {
  const startedOn = dayKey(new Date());
  await testDb.settings.put({
    ...DEFAULT_SETTINGS,
    dprEnabled,
    dprPlateau: {
      steps: [
        { exerciseId: "bench", rung: "variant", startedOn, weeks: 4, variantId: "cgbp" },
        { exerciseId: "squat", rung: "tempo", startedOn, weeks: 4, tempo: "3-2-X" },
      ],
    },
  });
  const sessionId = await startSessionFromRoutine(
    USER_ID,
    { id: "push", name: "Push" },
    [item("bench", 0), item("squat", 1, "2-0-1"), item("fly", 2)],
    testDb,
  );
  return (await testDb.sessionExercises.where("sessionId").equals(sessionId).toArray())
    .sort((a, b) => a.position - b.position)
    .map((se) => [se.exerciseId, se.tempo]);
}

describe("a workout under a plateau rung (issue #914)", () => {
  it("swaps in the variant and sets the tempo rung's tempo", async () => {
    expect(await start(true)).toEqual([
      ["cgbp", null],
      ["squat", "3-2-X"],
      ["fly", null],
    ]);
  });

  it("leaves the routine as it is with PRP off", async () => {
    expect(await start(false)).toEqual([
      ["bench", null],
      ["squat", "2-0-1"],
      ["fly", null],
    ]);
  });
});
