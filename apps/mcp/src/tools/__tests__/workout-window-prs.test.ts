import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { getWorkout } from "../get-workout.js";
import { logPastWorkout } from "../log-past-workout.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("a workout's 30/60/90 day PRs (#1038)", () => {
  let admin: postgres.Sql;
  let context: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, primary_muscles)
      VALUES ('barbell-row', 'Barbell Row', 'weight_reps', '{lats}'),
        ('leg-press', 'Leg Press', 'weight_reps', '{quadriceps}')
    `;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  const row = (weight: number) => [{ exercise: "barbell row", sets: [{ weight, reps: 8 }] }];

  it("marks a set that beats the last 90 days but not the all-time best", async () => {
    await logPastWorkout(context, { startedAt: "2026-08-14T17:00:00Z", exercises: row(185) });
    await logPastWorkout(context, { startedAt: "2026-11-20T17:00:00Z", exercises: row(155) });
    const today = await logPastWorkout(context, {
      startedAt: "2027-01-01T17:00:00Z",
      exercises: row(165),
    });

    const workout = await getWorkout(context, today.id);
    const set = workout.exercises[0]?.sets[0];
    expect(set?.prKinds).toEqual([]);
    expect(set?.windowPr).toMatchObject({ days: 90, kind: "1rm" });
    expect(set?.windowPr?.allTimeBestAt.slice(0, 10)).toBe("2026-08-14");
  });

  it("leaves an all-time PR's window empty", async () => {
    const best = await logPastWorkout(context, {
      startedAt: "2027-01-01T20:00:00Z",
      exercises: row(195),
    });
    const set = (await getWorkout(context, best.id)).exercises[0]?.sets[0];
    expect(set?.prKinds).toContain("1rm");
    expect(set?.windowPr).toBeNull();
  });

  it("still marks a set whose only all-time PR is a hidden kind (volume)", async () => {
    const press = (weight: number, reps: number) => [
      { exercise: "leg press", sets: [{ weight, reps }] },
    ];
    await logPastWorkout(context, { startedAt: "2026-08-14T17:00:00Z", exercises: press(300, 5) });
    await logPastWorkout(context, { startedAt: "2026-11-20T17:00:00Z", exercises: press(250, 5) });
    const today = await logPastWorkout(context, {
      startedAt: "2027-01-01T18:00:00Z",
      exercises: press(200, 15),
    });
    const set = (await getWorkout(context, today.id)).exercises[0]?.sets[0];
    expect(set?.prKinds).toContain("volume");
    expect(set?.windowPr).toMatchObject({ days: 90, kind: "1rm" });
  });
});
