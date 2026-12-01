import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { dprStatus } from "../dpr-status.js";
import { setPrpGoal, setPrpTier } from "../prp-tiers.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("set_prp_goal and set_prp_tier (#907)", () => {
  let admin: postgres.Sql;
  let context: UserContext;
  let programId = "";

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, mechanic, equipment, primary_muscles) VALUES
        ('barbell-squat', 'Barbell Squat', 'weight_reps', 'compound', 'barbell', '{quadriceps}'),
        ('leg-extensions', 'Leg Extensions', 'weight_reps', 'isolation', 'machine', '{quadriceps}')
    `;
    const [program] = await admin<{ id: string }[]>`
      INSERT INTO programs (user_id, name, is_active) VALUES (${USER_A}, 'PPL', true) RETURNING id
    `;
    programId = program?.id ?? "";
    await admin`UPDATE users SET dpr_enabled = true WHERE id = ${USER_A}`;
    const [block] = await admin<{ id: string }[]>`
      INSERT INTO dpr_blocks (user_id, started_at, weeks, ends_at, aggressiveness, experience)
      VALUES (${USER_A}, now(), 8, now() + interval '8 weeks', 'moderate', 'intermediate')
      RETURNING id
    `;
    const [squat] = await admin<
      { id: string }[]
    >`SELECT id FROM exercises WHERE slug = 'barbell-squat'`;
    await admin`
      INSERT INTO dpr_block_lifts (user_id, block_id, exercise_id, position)
      VALUES (${USER_A}, ${block?.id ?? ""}, ${squat?.id ?? ""}, 0)
    `;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  it("defaults a program to both and previews a change without writing", async () => {
    expect((await dprStatus(context)).goal.goal).toBe("both");
    const preview = await setPrpGoal(context, { goal: "strength", dryRun: true });
    expect(preview).toMatchObject({ dryRun: true, previous: "both", goal: "strength" });
    expect((await dprStatus(context)).goal.goal).toBe("both");
  });

  it("sets the goal on the active program and bumps its sync row", async () => {
    const [before] = await admin<
      { server_seq: string }[]
    >`SELECT server_seq FROM programs WHERE id = ${programId}`;
    const result = await setPrpGoal(context, { goal: "size" });
    expect(result).toMatchObject({ program: { name: "PPL" }, previous: "both", goal: "size" });
    const status = await dprStatus(context);
    expect(status.goal).toEqual({ goal: "size", program: { id: programId, name: "PPL" } });
    const [after] = await admin<
      { server_seq: string }[]
    >`SELECT server_seq FROM programs WHERE id = ${programId}`;
    expect(Number(after?.server_seq)).toBeGreaterThan(Number(before?.server_seq));
  });

  it("finds a program by name and rejects an unknown one", async () => {
    expect(await setPrpGoal(context, { goal: "both", program: "ppl" })).toMatchObject({
      goal: "both",
      changed: true,
    });
    await expect(setPrpGoal(context, { goal: "both", program: "nope" })).rejects.toThrow(
      /No program/,
    );
  });

  it("overrides a lift's tier and clears it with auto", async () => {
    const preview = await setPrpTier(context, {
      exercise: "barbell squat",
      tier: "accessory",
      dryRun: true,
    });
    expect(preview).toMatchObject({
      inferredTier: "main",
      override: "accessory",
      tier: "accessory",
    });
    expect((await dprStatus(context)).lifts[0]?.tier.override).toBeNull();

    await setPrpTier(context, { exercise: "Barbell Squat", tier: "secondary" });
    expect((await dprStatus(context)).lifts[0]?.tier).toEqual({
      tier: "secondary",
      inferred: "main",
      override: "secondary",
    });

    const cleared = await setPrpTier(context, { exercise: "Barbell Squat", tier: "auto" });
    expect(cleared).toMatchObject({ previousOverride: "secondary", override: null, tier: "main" });
    expect((await dprStatus(context)).lifts[0]?.tier.override).toBeNull();
  });

  it("infers an isolation lift as an accessory", async () => {
    const result = await setPrpTier(context, {
      exercise: "leg extensions",
      tier: "auto",
      dryRun: true,
    });
    expect(result.tier).toBe("accessory");
  });
});
