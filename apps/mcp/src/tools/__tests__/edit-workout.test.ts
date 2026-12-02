import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, USER_B, resetTestDb, testContext } from "../../test/test-db.js";
import { editWorkout } from "../edit-workout.js";
import { getPrs } from "../get-prs.js";
import { getWorkout } from "../get-workout.js";
import { logPastWorkout } from "../log-past-workout.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("edit_workout (#882)", () => {
  let admin: postgres.Sql;
  let context: UserContext;
  let otherContext: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    otherContext = testContext(USER_B);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, primary_muscles) VALUES
        ('squat', 'Squat', 'weight_reps', '{quadriceps}'),
        ('front-squat', 'Front Squat', 'weight_reps', '{quadriceps}'),
        ('leg-press', 'Leg Press', 'weight_reps', '{quadriceps}')
    `;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
    await otherContext.db.$client.end();
  });

  async function legDay(startedAt: string, weight: number) {
    return logPastWorkout(context, {
      startedAt,
      durationMinutes: 50,
      name: "Legs",
      exercises: [
        {
          exercise: "squat",
          sets: [
            { weight, reps: 5 },
            { weight, reps: 5 },
          ],
        },
      ],
    });
  }

  it("previews by default, then supersedes the set and moves the PR to a later workout", async () => {
    const early = await legDay("2026-09-01T17:00:00Z", 225);
    await legDay("2026-09-08T17:00:00Z", 220);
    const first = early.exercises[0]?.sets[0];
    const second = early.exercises[0]?.sets[1];
    if (!first || !second) throw new Error("no sets");
    const lower = {
      sessionId: early.id,
      sets: {
        update: [
          { setId: first.id, weight: 205 },
          { setId: second.id, weight: 205 },
        ],
      },
    };

    const preview = await editWorkout(context, lower);
    expect(preview).toMatchObject({ dryRun: true, changed: true, setsWritten: 2 });
    expect(preview.prs.gained).toEqual(expect.arrayContaining(["Squat 1rm"]));
    expect((await getWorkout(context, early.id)).exercises[0]?.sets[0]?.weight).toBe(225);

    await editWorkout(context, { ...lower, dryRun: false });
    const detail = await getWorkout(context, early.id);
    expect(detail.exercises[0]?.sets.map((set) => set.weight)).toEqual([205, 205]);
    // The stored row is never changed (ADR-003).
    const [original] = await admin`SELECT weight, deleted_at FROM sets WHERE id = ${first.id}`;
    expect(original).toMatchObject({ weight: "225.00", deleted_at: null });
    const prs = await getPrs(context, { exercise: "squat", kind: "weight" });
    expect(prs).toEqual([expect.objectContaining({ value: 220 })]);
  });

  it("logs and marks calibration sets (#912)", async () => {
    const logged = await logPastWorkout(context, {
      startedAt: "2026-09-15T17:00:00Z",
      durationMinutes: 40,
      exercises: [
        {
          exercise: "leg-press",
          sets: [
            { weight: 400, reps: 6, rpe: 9, calibration: true },
            { weight: 360, reps: 8, rpe: 8 },
          ],
        },
      ],
    });
    const [top, backoff] = logged.exercises[0]?.sets ?? [];
    if (!top || !backoff) throw new Error("no sets");
    expect(top.calibration).toBe(true);
    expect(backoff.calibration).toBe(false);

    await editWorkout(context, {
      sessionId: logged.id,
      sets: {
        update: [
          { setId: top.id, calibration: false },
          { setId: backoff.id, calibration: true },
        ],
      },
      dryRun: false,
    });
    const detail = await getWorkout(context, logged.id);
    expect(detail.exercises[0]?.sets.map((set) => set.calibration)).toEqual([false, true]);
    // An edit that leaves the flag alone keeps it.
    const marked = detail.exercises[0]?.sets[1];
    if (!marked) throw new Error("no set");
    await editWorkout(context, {
      sessionId: logged.id,
      sets: { update: [{ setId: marked.id, reps: 9 }] },
      dryRun: false,
    });
    expect((await getWorkout(context, logged.id)).exercises[0]?.sets[1]).toMatchObject({
      reps: 9,
      calibration: true,
    });
  });

  it("moves the date with every set, the day's pain and the gym", async () => {
    const day = await legDay("2026-09-15T17:00:00Z", 135);
    const [injury] = await admin`
      INSERT INTO injuries (user_id, area, side, started_on, device_id)
      VALUES (${USER_A}, 'knee', 'left', '2026-09-01', 'phone') RETURNING id`;
    await admin`
      INSERT INTO pain_checkins (user_id, injury_id, day, pain_level, device_id)
      VALUES (${USER_A}, ${injury?.id}, '2026-09-15', 3, 'phone')`;
    await admin`INSERT INTO gyms (user_id, name, device_id) VALUES (${USER_A}, 'Home', 'phone')`;

    const result = await editWorkout(context, {
      sessionId: day.id,
      startedAt: "2026-09-14T17:00:00Z",
      gym: "Home",
      pain: [{ injury: injury?.id, level: 5 }],
      dryRun: false,
    });
    expect(result.painDay).toBe("2026-09-14");
    const detail = await getWorkout(context, day.id);
    expect(detail.gym?.name).toBe("Home");
    expect(detail.startedAt).toBe("2026-09-14T17:00:00.000Z");
    for (const [index, set] of (detail.exercises[0]?.sets ?? []).entries()) {
      expect(set.completedAt).toBe(
        day.exercises[0]?.sets[index]?.completedAt.replace("15T", "14T"),
      );
    }
    const checkins = await admin`
      SELECT day::text, pain_level FROM pain_checkins WHERE deleted_at IS NULL`;
    expect(checkins).toEqual([{ day: "2026-09-14", pain_level: 5 }]);
  });

  it("adds, replaces and removes exercises", async () => {
    const day = await legDay("2026-09-22T17:00:00Z", 135);
    const item = day.exercises[0];
    if (!item) throw new Error("no exercise");
    await editWorkout(context, {
      sessionId: day.id,
      exercises: {
        replace: [{ sessionExerciseId: item.sessionExerciseId, exercise: "front squat" }],
        add: [{ exercise: "leg press", sets: [{ weight: 300, reps: 10 }] }],
      },
      dryRun: false,
    });
    let detail = await getWorkout(context, day.id);
    expect(detail.exercises.map((row) => row.exerciseName)).toEqual(["Front Squat", "Leg Press"]);
    expect(detail.exercises[1]?.sets[0]).toMatchObject({ weight: 300, reps: 10 });

    await editWorkout(context, {
      sessionId: day.id,
      exercises: { remove: [item.sessionExerciseId] },
      dryRun: false,
    });
    detail = await getWorkout(context, day.id);
    expect(detail.exercises.map((row) => row.exerciseName)).toEqual(["Leg Press"]);
  });

  it("refuses a workout in progress, another user's, and a future end", async () => {
    const [live] = await admin`
      INSERT INTO sessions (user_id, name, started_at, device_id)
      VALUES (${USER_A}, 'Live', now(), 'phone') RETURNING id`;
    await expect(editWorkout(context, { sessionId: live?.id, name: "x" })).rejects.toThrow(
      /in progress/,
    );
    const day = await legDay("2026-09-29T17:00:00Z", 135);
    await expect(editWorkout(otherContext, { sessionId: day.id, name: "x" })).rejects.toThrow(
      /No workout/,
    );
    await expect(
      editWorkout(context, { sessionId: day.id, startedAt: new Date().toISOString() }),
    ).rejects.toThrow(/future/);
  });
});
