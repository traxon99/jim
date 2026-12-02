import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { dprStatus } from "../dpr-status.js";
import { logPastWorkout } from "../log-past-workout.js";
import { applyPrpPlateauStep } from "../prp-plateau.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe.skipIf(!process.env.TEST_DATABASE_URL)("apply_prp_plateau_step (#914)", () => {
  let admin: postgres.Sql;
  let context: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    const rows = await admin<{ id: string; slug: string }[]>`
      INSERT INTO exercises (slug, name, tracking_type, mechanic, equipment, primary_muscles) VALUES
        ('barbell-squat', 'Barbell Squat', 'weight_reps', 'compound', 'barbell', '{quadriceps}'),
        ('bench-press', 'Bench Press', 'weight_reps', 'compound', 'barbell', '{chest}'),
        ('close-grip-bench-press', 'Close-Grip Bench Press', 'weight_reps', 'compound', 'barbell', '{chest,triceps}'),
        ('deficit-bench-press', 'Deficit Bench Press', 'weight_reps', 'compound', 'barbell', '{chest}')
      RETURNING id, slug
    `;
    const ids = Object.fromEntries(rows.map((row) => [row.slug, row.id]));
    await admin`UPDATE users SET dpr_enabled = true WHERE id = ${USER_A}`;
    // The user dislikes one variant: PRP never picks it.
    await admin`
      INSERT INTO exercise_preferences (user_id, exercise_slug, preference)
      VALUES (${USER_A}, 'deficit-bench-press', 'dislike')
    `;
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

  const bench = async () =>
    (await dprStatus(context)).lifts.find((lift) => lift.exercise.name === "Bench Press");

  it("shows no suggestion for a lift that isn't stalled, and won't accept one", async () => {
    expect((await bench())?.plateau).toMatchObject({
      active: null,
      suggestion: null,
      hold: "not_stalled",
    });
    await expect(
      applyPrpPlateauStep(context, { exercise: "bench press", action: "accept" }),
    ).rejects.toThrow(/doesn't suggest/);
  });

  it("previews a chosen rung without writing", async () => {
    const preview = await applyPrpPlateauStep(context, {
      exercise: "bench press",
      action: "accept",
      rung: "range",
      dryRun: true,
    });
    expect(preview).toMatchObject({ dryRun: true, changed: true });
    // Bench runs the strength profile's 3–6, so the range rung moves it to 8–10.
    expect(preview.plateau?.active).toMatchObject({ rung: "range", range: { low: 8, high: 10 } });
    expect((await bench())?.plateau.active).toBeNull();
  });

  it("runs a range rung, and the call runs at its range", async () => {
    const result = await applyPrpPlateauStep(context, {
      exercise: "bench press",
      action: "accept",
      rung: "range",
      weeks: 3,
    });
    expect(result.nextCall?.repRange).toEqual({ low: 8, high: 10 });
    const lift = await bench();
    expect(lift?.plateau.active).toMatchObject({ rung: "range", weeks: 3 });
    // Seeded from bench's e1RM at the new range: 8 reps at RPE 8 or so.
    expect(lift?.nextCall.weight).toBeGreaterThan(120);
    expect(lift?.nextCall.weight).toBeLessThanOrEqual(150);
  });

  it("ends the rung, and has nothing to end after", async () => {
    const ended = await applyPrpPlateauStep(context, { exercise: "bench press", action: "end" });
    expect(ended.plateau?.active).toBeNull();
    await expect(
      applyPrpPlateauStep(context, { exercise: "bench press", action: "end" }),
    ).rejects.toThrow(/no plateau rung/);
  });

  it("picks a close variant that isn't disliked, and the call is the variant's", async () => {
    const result = await applyPrpPlateauStep(context, {
      exercise: "bench press",
      action: "accept",
      rung: "variant",
    });
    expect(result.plateau?.active?.variant?.name).toBe("Close-Grip Bench Press");
    // Seeded from bench's e1RM, a bit lighter.
    expect(result.nextCall?.weight).toBeGreaterThan(100);
    expect(result.nextCall?.weight).toBeLessThanOrEqual(150);
    await applyPrpPlateauStep(context, { exercise: "bench press", action: "end" });
  });

  it("only acts on focused lifts and takes 3–6 weeks", async () => {
    await expect(
      applyPrpPlateauStep(context, { exercise: "close-grip bench press", action: "end" }),
    ).rejects.toThrow(/isn't a focused lift/);
    await expect(
      applyPrpPlateauStep(context, { exercise: "bench press", action: "accept", weeks: 8 }),
    ).rejects.toThrow(/3 to 6/);
  });
});
