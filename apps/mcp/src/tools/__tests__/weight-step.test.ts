import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { setWeightStep } from "../weight-step.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("set_weight_step (#852)", () => {
  let admin: postgres.Sql;
  let context: UserContext;
  const stored = async () =>
    (await admin`SELECT machine_steps FROM users WHERE id = ${USER_A}`)[0]?.machine_steps;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, mechanic, equipment, primary_muscles) VALUES
        ('lat-pulldown', 'Lat Pulldown', 'weight_reps', 'compound', 'cable', '{lats}'),
        ('barbell-squat', 'Barbell Squat', 'weight_reps', 'compound', 'barbell', '{quadriceps}')
    `;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  it("previews, saves and clears a correction", async () => {
    const input = { exercise: "Lat Pulldown", step: 7.5, lightest: 10 };
    expect(await setWeightStep(context, { ...input, dryRun: true })).toMatchObject({
      dryRun: true,
      previous: { source: "default", step: 5 },
      weightStep: { source: "corrected", step: 7.5, lightest: 10 },
    });
    expect(await stored()).toEqual({});
    await setWeightStep(context, input);
    expect(Object.values(await stored())).toEqual([
      { none: { start: 10, step: 7.5, units: "lb" } },
    ]);
    expect(await setWeightStep(context, { exercise: "Lat Pulldown", step: "auto" })).toMatchObject({
      weightStep: { source: "default", step: 5 },
    });
    expect(await stored()).toEqual({});
  });

  it("refuses a lift with no stack", async () => {
    await expect(setWeightStep(context, { exercise: "Barbell Squat", step: 5 })).rejects.toThrow(
      /isn't a cable or machine/,
    );
  });
});
