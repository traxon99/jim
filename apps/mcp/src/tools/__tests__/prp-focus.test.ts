import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { dprStatus } from "../dpr-status.js";
import { logPastWorkout } from "../log-past-workout.js";
import { setPrpFocus } from "../prp-focus.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("set_prp_focus (#887)", () => {
  let admin: postgres.Sql;
  let context: UserContext;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    const rows = await admin<{ id: string; slug: string }[]>`
      INSERT INTO exercises (slug, name, tracking_type, primary_muscles) VALUES
        ('barbell-squat', 'Barbell Squat', 'weight_reps', '{quadriceps}'),
        ('bench-press', 'Bench Press', 'weight_reps', '{chest}'),
        ('reverse-lunge', 'Reverse Lunge', 'weight_reps', '{quadriceps}'),
        ('calf-raise', 'Calf Raise', 'weight_reps', '{calves}'),
        ('plank', 'Plank', 'time', '{abdominals}')
      RETURNING id, slug
    `;
    for (const row of rows) ids[row.slug] = row.id;
    await admin`UPDATE users SET dpr_enabled = true WHERE id = ${USER_A}`;
    const [block] = await admin<{ id: string }[]>`
      INSERT INTO dpr_blocks (user_id, started_at, weeks, ends_at, aggressiveness, experience)
      VALUES (${USER_A}, now() - interval '1 week', 8, now() + interval '7 weeks', 'moderate', 'intermediate')
      RETURNING id
    `;
    await admin`
      INSERT INTO dpr_block_lifts (user_id, block_id, exercise_id, position, baseline_e1rm, goal_e1rm) VALUES
        (${USER_A}, ${block?.id ?? ""}, ${ids["barbell-squat"] ?? ""}, 0, 300, 320),
        (${USER_A}, ${block?.id ?? ""}, ${ids["bench-press"] ?? ""}, 1, 200, 210)
    `;
    // A Reverse Lunge session two days ago: 100 lb × 10 @ RPE 8.
    await logPastWorkout(context, {
      startedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      exercises: [
        {
          exercise: "reverse lunge",
          sets: [
            { weight: 100, reps: 10, rpe: 8 },
            { weight: 100, reps: 10, rpe: 8 },
          ],
        },
      ],
    });
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  const focused = async () => (await dprStatus(context)).lifts.map((lift) => lift.exercise.name);

  it("previews without writing", async () => {
    const preview = await setPrpFocus(context, { add: ["reverse lunge"], dryRun: true });
    expect(preview.dryRun).toBe(true);
    expect(preview.lifts.map((lift) => lift.exercise.name)).toEqual([
      "Barbell Squat",
      "Bench Press",
      "Reverse Lunge",
    ]);
    expect(await focused()).toEqual(["Barbell Squat", "Bench Press"]);
  });

  it("adds lifts outside the top picks, with a baseline and goal from history", async () => {
    const result = await setPrpFocus(context, { add: ["Reverse Lunge", "calf raise"] });
    expect(result.added.map((lift) => lift.name)).toEqual(["Reverse Lunge", "Calf Raise"]);
    expect(await focused()).toEqual([
      "Barbell Squat",
      "Bench Press",
      "Reverse Lunge",
      "Calf Raise",
    ]);
    const lunge = result.lifts.find((lift) => lift.exercise.name === "Reverse Lunge");
    expect(lunge?.baselineE1rm).toBeGreaterThan(100);
    expect(lunge?.goalE1rm).toBeGreaterThan(lunge?.baselineE1rm ?? 0);
    // No history yet: PRP sets the baseline from its first session.
    const calf = result.lifts.find((lift) => lift.exercise.name === "Calf Raise");
    expect(calf).toMatchObject({ baselineE1rm: null, goalE1rm: null });
  });

  it("removes a lift, tombstoning it, and renumbers the rest", async () => {
    const result = await setPrpFocus(context, { remove: ["bench press"] });
    expect(result.removed).toEqual([{ id: ids["bench-press"], name: "Bench Press" }]);
    expect(await focused()).toEqual(["Barbell Squat", "Reverse Lunge", "Calf Raise"]);
    const rows = await admin<{ position: number; deleted: boolean }[]>`
      SELECT position, deleted_at IS NOT NULL AS deleted FROM dpr_block_lifts
      WHERE exercise_id = ${ids["bench-press"] ?? ""}
    `;
    expect(rows).toEqual([{ position: 1, deleted: true }]);
    const positions = await admin<{ position: number }[]>`
      SELECT position FROM dpr_block_lifts WHERE deleted_at IS NULL ORDER BY position
    `;
    expect(positions.map((row) => row.position)).toEqual([0, 1, 2]);
  });

  it("refuses unweighted lifts, an empty block, and lifts not focused", async () => {
    await expect(setPrpFocus(context, { add: ["plank"] })).rejects.toThrow(/isn't a weighted lift/);
    await expect(setPrpFocus(context, { remove: ["bench press"] })).rejects.toThrow(
      /isn't a focused lift/,
    );
    await expect(
      setPrpFocus(context, { remove: ["barbell squat", "reverse lunge", "calf raise"] }),
    ).rejects.toThrow(/at least one/);
    await setPrpFocus(context, { add: ["bench press"] });
    await admin`
      INSERT INTO exercises (slug, name, tracking_type) VALUES
        ('deadlift', 'Deadlift', 'weight_reps'), ('overhead-press', 'Overhead Press', 'weight_reps')
    `;
    // No cap on focused lifts (issue #889): a sixth lift goes in.
    const six = await setPrpFocus(context, { add: ["deadlift", "overhead press"] });
    expect(six.lifts).toHaveLength(6);
  });

  it("adds every program lift with a recorded weight (#889)", async () => {
    const [ex] = await admin<{ id: string }[]>`
      INSERT INTO exercises (slug, name, tracking_type) VALUES ('barbell-row', 'Barbell Row', 'weight_reps')
      RETURNING id
    `;
    const [unlogged] = await admin<{ id: string }[]>`
      INSERT INTO exercises (slug, name, tracking_type) VALUES ('hip-thrust', 'Hip Thrust', 'weight_reps')
      RETURNING id
    `;
    await logPastWorkout(context, {
      startedAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      exercises: [{ exercise: "barbell row", sets: [{ weight: 135, reps: 8, rpe: 8 }] }],
    });
    const [program] = await admin<{ id: string }[]>`
      INSERT INTO programs (user_id, name, is_active) VALUES (${USER_A}, 'Full body', true) RETURNING id
    `;
    const [routine] = await admin<{ id: string }[]>`
      INSERT INTO routines (user_id, name) VALUES (${USER_A}, 'Day A') RETURNING id
    `;
    await admin`
      INSERT INTO program_routines (user_id, program_id, routine_id, position)
      VALUES (${USER_A}, ${program?.id ?? ""}, ${routine?.id ?? ""}, 0)
    `;
    await admin`
      INSERT INTO routine_exercises (user_id, routine_id, exercise_id, position) VALUES
        (${USER_A}, ${routine?.id ?? ""}, ${ids["reverse-lunge"] ?? ""}, 0),
        (${USER_A}, ${routine?.id ?? ""}, ${ex?.id ?? ""}, 1),
        (${USER_A}, ${routine?.id ?? ""}, ${unlogged?.id ?? ""}, 2),
        (${USER_A}, ${routine?.id ?? ""}, ${ids.plank ?? ""}, 3)
    `;
    const result = await setPrpFocus(context, { addProgramLifts: true, dryRun: true });
    // Reverse Lunge is already focused; Hip Thrust has no weight logged; Plank isn't weighted.
    expect(result.added.map((lift) => lift.name)).toEqual(["Barbell Row"]);
    expect(result.lifts.at(-1)?.exercise.name).toBe("Barbell Row");
  });

  it("needs a running block", async () => {
    await admin`UPDATE dpr_blocks SET status = 'completed'`;
    await expect(setPrpFocus(context, { add: ["deadlift"] })).rejects.toThrow(/No PRP block/);
  });
});
