import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { dprStatus } from "../dpr-status.js";
import { logPastWorkout } from "../log-past-workout.js";
import { setPrpRotation } from "../prp-rotation.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe.skipIf(!process.env.TEST_DATABASE_URL)("set_prp_rotation (#911)", () => {
  let admin: postgres.Sql;
  let context: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    const rows = await admin<{ id: string; slug: string }[]>`
      INSERT INTO exercises (slug, name, tracking_type, mechanic, equipment, primary_muscles) VALUES
        ('barbell-squat', 'Barbell Squat', 'weight_reps', 'compound', 'barbell', '{quadriceps}'),
        ('bench-press', 'Bench Press', 'weight_reps', 'compound', 'barbell', '{chest}'),
        ('calf-raise', 'Calf Raise', 'weight_reps', 'isolation', 'machine', '{calves}')
      RETURNING id, slug
    `;
    const ids = Object.fromEntries(rows.map((row) => [row.slug, row.id]));
    await admin`UPDATE users SET dpr_enabled = true WHERE id = ${USER_A}`;
    const [block] = await admin<{ id: string }[]>`
      INSERT INTO dpr_blocks (user_id, started_at, weeks, ends_at, aggressiveness, experience)
      VALUES (${USER_A}, now() - interval '3 weeks', 8, now() + interval '5 weeks', 'moderate', 'intermediate')
      RETURNING id
    `;
    await admin`
      INSERT INTO dpr_block_lifts (user_id, block_id, exercise_id, position) VALUES
        (${USER_A}, ${block?.id ?? ""}, ${ids["barbell-squat"] ?? ""}, 0),
        (${USER_A}, ${block?.id ?? ""}, ${ids["bench-press"] ?? ""}, 1)
    `;
    for (const back of [14, 7]) {
      await logPastWorkout(context, {
        startedAt: new Date(Date.now() - back * DAY_MS).toISOString(),
        exercises: [
          { exercise: "barbell squat", sets: [{ weight: 200, reps: 8, rpe: 8 }] },
          { exercise: "bench press", sets: [{ weight: 150, reps: 8, rpe: 8 }] },
        ],
      });
    }
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  const pushedOf = async () => {
    const status = await dprStatus(context);
    return Object.fromEntries(
      status.lifts.map((lift) => [lift.exercise.name, lift.rotation?.pushed ?? null]),
    );
  };

  it("needs something to change", async () => {
    await expect(setPrpRotation(context, {})).rejects.toThrow(/Name a lift/);
  });

  it("previews a pin without writing", async () => {
    const before = await pushedOf();
    const preview = await setPrpRotation(context, { pin: ["bench press"], dryRun: true });
    expect(preview).toMatchObject({ dryRun: true, changed: true, pinned: ["Bench Press"] });
    expect(preview.lifts.find((l) => l.exercise.name === "Bench Press")).toMatchObject({
      pushed: true,
      reason: "pinned",
    });
    expect(await pushedOf()).toEqual(before);
  });

  it("pins a lift, so the other is held and STAYs", async () => {
    await setPrpRotation(context, { pin: ["bench press"] });
    expect(await pushedOf()).toEqual({ "Barbell Squat": false, "Bench Press": true });
    const status = await dprStatus(context);
    const squat = status.lifts.find((l) => l.exercise.name === "Barbell Squat");
    expect(squat?.nextCall).toMatchObject({ call: "hold", held: true, weight: 200 });
    expect(squat?.nextCall.targetRpe).toBeLessThanOrEqual(8);
    expect(status.rotation?.pins).toHaveLength(1);
  });

  it("skips a pinned lift for this week and lifts the skip", async () => {
    const skipped = await setPrpRotation(context, { skip: ["bench press"] });
    expect(skipped.skipped).toEqual(["Bench Press"]);
    expect(skipped.config.skips).toHaveLength(1);
    expect((await pushedOf())["Bench Press"]).toBe(false);
    await setPrpRotation(context, { unskip: ["bench press"], unpin: ["bench press"] });
    expect((await dprStatus(context)).rotation?.pins).toEqual([]);
  });

  it("sets a manual count and returns to automatic", async () => {
    await setPrpRotation(context, { count: 2 });
    expect(await pushedOf()).toEqual({ "Barbell Squat": true, "Bench Press": true });
    const auto = await setPrpRotation(context, { count: "auto" });
    expect(auto.config.count).toBeNull();
    expect(auto.rotation?.automatic).toBe(true);
  });

  it("only pins and skips focused lifts", async () => {
    await expect(setPrpRotation(context, { pin: ["calf raise"] })).rejects.toThrow(
      /isn't a focused lift/,
    );
    await expect(setPrpRotation(context, { count: 0 })).rejects.toThrow(/1 to 30/);
  });
});
