import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { getWorkout } from "../get-workout.js";
import { logPastWorkout } from "../log-past-workout.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("a workout's partner (#891)", () => {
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

  const bench = [{ exercise: "bench press", sets: [{ weight: 185, reps: 8 }] }];

  it("reports no partner for a workout done alone", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2026-11-20T17:00:00Z",
      exercises: bench,
    });
    expect((await getWorkout(context, logged.id)).partner).toBeNull();
  });

  it("returns the partner's live sets apart from the user's own", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2026-11-21T17:00:00Z",
      exercises: bench,
    });
    const [section] = await admin<{ id: string; exercise_id: string }[]>`
      SELECT id, exercise_id FROM session_exercises WHERE session_id = ${logged.id}
    `;
    if (!section) throw new Error("no session exercise");
    await admin`UPDATE sessions SET partner_name = 'Sarah' WHERE id = ${logged.id}`;
    await admin`
      INSERT INTO partner_sets (user_id, session_id, session_exercise_id, exercise_id, partner_name, set_index, weight, reps, deleted_at)
      VALUES
        (${USER_A}, ${logged.id}, ${section.id}, ${section.exercise_id}, 'Sarah', 1, 100, 9, NULL),
        (${USER_A}, ${logged.id}, ${section.id}, ${section.exercise_id}, 'Sarah', 0, 95, 10, NULL),
        (${USER_A}, ${logged.id}, ${section.id}, ${section.exercise_id}, 'Sarah', 2, 100, 1, now())
    `;
    const workout = await getWorkout(context, logged.id);
    expect(workout.partner).toMatchObject({
      name: "Sarah",
      exercises: [
        {
          exerciseName: "Bench Press",
          sets: [
            { setIndex: 0, weight: 95, reps: 10 },
            { setIndex: 1, weight: 100, reps: 9 },
          ],
        },
      ],
    });
    // The user's own sets are untouched.
    expect(workout.exercises[0]?.sets).toHaveLength(1);
  });
});
