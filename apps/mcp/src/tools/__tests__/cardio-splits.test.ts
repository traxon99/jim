import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { exerciseHistory } from "../exercise-history.js";
import { getWorkout } from "../get-workout.js";
import { logPastWorkout } from "../log-past-workout.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("a GPS run's splits (#1040)", () => {
  let admin: postgres.Sql;
  let context: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    await admin`
      INSERT INTO exercises (slug, name, category, tracking_type, primary_muscles)
      VALUES ('cardio-running-outdoor', 'Running (Outdoor)', 'cardio', 'distance_time', '{quadriceps}')
    `;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  it("come back with the workout and the exercise's history", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2027-01-01T13:00:00Z",
      exercises: [
        { exercise: "running (outdoor)", sets: [{ distance: 2.4, durationSeconds: 1280 }] },
      ],
    });
    const workout = async () => (await getWorkout(context, logged.id)).exercises[0]?.sets[0];
    expect((await workout())?.splitSeconds).toBeNull();
    // Sets are append-only, so the phone's row goes in beside it.
    await admin`
      INSERT INTO sets (id, user_id, session_exercise_id, set_index, kind, distance, duration_seconds, split_seconds, completed_at, supersedes_id)
      SELECT gen_random_uuid(), user_id, session_exercise_id, set_index, kind, distance, duration_seconds, '{540,530}', completed_at, id
      FROM sets
    `;
    expect((await workout())?.splitSeconds).toEqual([540, 530]);
    const history = JSON.stringify(
      await exerciseHistory(context, { exercise: "running (outdoor)" }),
    );
    expect(history).toContain('"splitSeconds":[540,530]');
    expect(history).toContain('"durationSeconds":1280');
  });
});
