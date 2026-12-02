import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { UserContext } from "../../context.js";
import { USER_A, resetTestDb, testContext } from "../../test/test-db.js";
import { dprStatus } from "../dpr-status.js";
import { logPastWorkout } from "../log-past-workout.js";
import { endPrpPhase, renewPrpPhase, setPrpVolumeMode, startPrpPhase } from "../prp-phase.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe.skipIf(!process.env.TEST_DATABASE_URL)("PRP phases over MCP (#917)", () => {
  let admin: postgres.Sql;
  let context: UserContext;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, mechanic, equipment, primary_muscles) VALUES
        ('barbell-squat', 'Barbell Squat', 'weight_reps', 'compound', 'barbell', '{quadriceps}'),
        ('bench-press', 'Bench Press', 'weight_reps', 'compound', 'barbell', '{chest}'),
        ('plank', 'Plank', 'time', 'isolation', 'body_only', '{abdominals}')
    `;
    for (const back of [21, 14, 7]) {
      await logPastWorkout(context, {
        startedAt: new Date(Date.now() - back * DAY_MS).toISOString(),
        exercises: [
          {
            exercise: "barbell squat",
            sets: [
              { weight: 300 - back, reps: 5, rpe: 8 },
              { weight: 300 - back, reps: 5, rpe: 8 },
            ],
          },
          {
            exercise: "bench press",
            sets: [
              { weight: 200, reps: 8, rpe: 8 },
              { weight: 200, reps: 8, rpe: 8 },
            ],
          },
        ],
      });
    }
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
  });

  const blocks = () =>
    admin<{ status: string; rolling: boolean; weeks: number; volume_mode: boolean }[]>`
      SELECT status, rolling, weeks, volume_mode FROM dpr_blocks ORDER BY started_at, created_at
    `;

  it("needs weighted lifts and a valid length", async () => {
    await expect(startPrpPhase(context, { lifts: ["plank"] })).rejects.toThrow(/weighted lift/);
    await expect(startPrpPhase(context, {})).rejects.toThrow(/No active program/);
    await expect(startPrpPhase(context, { lifts: ["bench press"], weeks: 7 })).rejects.toThrow(
      /6, 8 or 12 weeks/,
    );
  });

  it("previews a rolling phase without writing", async () => {
    const preview = await startPrpPhase(context, {
      lifts: ["barbell squat", "bench press"],
      dryRun: true,
    });
    expect(preview.dryRun).toBe(true);
    expect(preview.block).toMatchObject({ rolling: true, week: 1, endsAt: null, ended: false });
    expect(await blocks()).toEqual([]);
  });

  it("starts a rolling phase with forecast goals and turns PRP on", async () => {
    const result = await startPrpPhase(context, {
      lifts: ["barbell squat", "bench press"],
      experience: "intermediate",
    });
    expect(result.enabled).toBe(true);
    expect(await blocks()).toEqual([
      { status: "active", rolling: true, weeks: 0, volume_mode: false },
    ]);

    const status = await dprStatus(context);
    expect(status.block).toMatchObject({ rolling: true, endsAt: null, effectiveEndsAt: null });
    expect(status.block?.forecastAt).toBe(`${status.deload?.next}T12:00:00.000Z`);
    expect(status.lifts.map((lift) => lift.exercise.name)).toEqual([
      "Barbell Squat",
      "Bench Press",
    ]);
    for (const lift of status.lifts) {
      expect(lift.e1rm.goalIsForecast).toBe(true);
      expect(lift.e1rm.baseline).not.toBeNull();
      expect(lift.e1rm.goal).toBeGreaterThan(0);
    }
    const [stored] = await admin<{ goal: string | null }[]>`
      SELECT goal_e1rm AS goal FROM dpr_block_lifts LIMIT 1
    `;
    expect(stored?.goal).toBeNull();

    await expect(startPrpPhase(context, { lifts: ["bench press"] })).rejects.toThrow(
      /already running/,
    );
  });

  it("switches mesocycle mode on the running phase", async () => {
    expect(await setPrpVolumeMode(context, { on: true })).toMatchObject({ changed: true });
    expect((await blocks())[0]?.volume_mode).toBe(true);
  });

  it("previews ending by default, with each lift's recap", async () => {
    const preview = await endPrpPhase(context, {});
    expect(preview.dryRun).toBe(true);
    expect(preview.lifts.map((lift) => lift.exercise.name)).toEqual([
      "Barbell Squat",
      "Bench Press",
    ]);
    expect(preview.lifts[0]?.hitGoal).toBeNull();
    expect((await blocks())[0]?.status).toBe("active");
  });

  it("renews: ends the phase and starts the next on the same lifts", async () => {
    const result = await renewPrpPhase(context, { dryRun: false });
    expect(result.ended.lifts).toHaveLength(2);
    expect(result.block).toMatchObject({ rolling: true, endsAt: null });
    expect(result.lifts.map((lift) => lift.exercise.name)).toEqual([
      "Barbell Squat",
      "Bench Press",
    ]);
    expect(await blocks()).toEqual([
      { status: "completed", rolling: true, weeks: 0, volume_mode: true },
      { status: "active", rolling: true, weeks: 0, volume_mode: true },
    ]);
    // The new baselines are the ended phase's final e1RMs, else its baselines.
    const status = await dprStatus(context);
    const ended = result.ended.lifts[0];
    expect(status.lifts[0]?.e1rm.baseline).toBe(ended?.finalE1rm ?? ended?.baselineE1rm);
  });

  it("ends with a deload week first, then finishes", async () => {
    const deload = await endPrpPhase(context, { deloadWeek: true, dryRun: false });
    expect(deload.block?.status).toBe("deload");
    expect((await dprStatus(context)).block?.status).toBe("deload");
    await expect(endPrpPhase(context, { deloadWeek: true, dryRun: false })).rejects.toThrow(
      /already in its deload week/,
    );

    const done = await endPrpPhase(context, { dryRun: false });
    expect(done.block?.status).toBe("completed");
    expect((await dprStatus(context)).block).toBeNull();
    await expect(endPrpPhase(context, {})).rejects.toThrow(/No PRP block is running/);
  });

  it("still starts a fixed block when asked", async () => {
    await startPrpPhase(context, { lifts: ["bench press"], weeks: 8 });
    const status = await dprStatus(context);
    expect(status.block).toMatchObject({ rolling: false, weeks: 8, forecastAt: null });
    expect(status.block?.endsAt).not.toBeNull();
    expect(status.lifts[0]?.e1rm.goalIsForecast).toBe(false);
  });
});
