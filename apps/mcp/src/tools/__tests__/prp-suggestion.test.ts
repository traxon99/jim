import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { getWorkout } from "../get-workout.js";
import { logPastWorkout } from "../log-past-workout.js";
import { getSets } from "../training-insights.js";

// The suggestion PRP logged with a workout's exercise (issue #906) comes back
// from get_workout and get_sets.
describe.skipIf(!process.env.TEST_DATABASE_URL)("a workout's stored PRP suggestion (#906)", () => {
  let admin: postgres.Sql;
  let context: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, primary_muscles)
      VALUES ('bench-press', 'Bench Press', 'weight_reps', '{chest}')
    `;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  const bench = [{ exercise: "bench press", sets: [{ weight: 185, reps: 8, rpe: 8 }] }];
  const suggestion = {
    call: "increase",
    weight: 190,
    targetReps: 6,
    rpeCap: 8,
    repRange: { low: 6, high: 10 },
    preset: "moderate",
    version: 1,
  };

  it("is null for a workout logged without one", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2026-11-20T17:00:00Z",
      exercises: bench,
    });
    const workout = await getWorkout(context, logged.id);
    expect(workout.exercises[0]?.prpSuggestion).toBeNull();
  });

  it("comes back on the exercise and on each of its sets", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2026-11-22T17:00:00Z",
      exercises: bench,
    });
    await admin`
      UPDATE session_exercises SET dpr_suggestion = ${JSON.stringify(suggestion)}::jsonb
      WHERE session_id = ${logged.id}
    `;
    const workout = await getWorkout(context, logged.id);
    expect(workout.exercises[0]?.prpSuggestion).toEqual(suggestion);

    const table = await getSets(context, { from: "2026-11-22", to: "2026-11-22" });
    expect(table.sets).toHaveLength(1);
    expect(table.sets[0]?.prpSuggestion).toEqual(suggestion);
  });

  it("reads a malformed stored value as none", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2026-11-24T17:00:00Z",
      exercises: bench,
    });
    await admin`
      UPDATE session_exercises SET dpr_suggestion = ${JSON.stringify({ call: "boost" })}::jsonb
      WHERE session_id = ${logged.id}
    `;
    expect((await getWorkout(context, logged.id)).exercises[0]?.prpSuggestion).toBeNull();
  });
});
