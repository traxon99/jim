import { uuidv7 } from "@jim/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { v1BodyMeasurements } from "../../api/body.js";
import type { UserContext } from "../../context.js";
import { USER_A, USER_B, resetTestDb, testContext } from "../../test/test-db.js";
import { logBodyMeasurement } from "../body-measurements-write.js";
import {
  getGarminActivities,
  getGarminStatus,
  getReadiness,
  getWorkoutHeartRate,
  removeGarminActivityTool,
  setGarminActivityWorkoutTool,
  updateGarminSettings,
} from "../garmin.js";
import { getBodyMeasurements } from "../get-body-measurements.js";

const START = new Date(Date.now() - 24 * 60 * 60_000);
const minute = (n: number) => new Date(START.getTime() + n * 60_000);

describe.skipIf(!process.env.TEST_DATABASE_URL)("Garmin tools (#966)", () => {
  let admin: postgres.Sql;
  let context: UserContext;
  let otherContext: UserContext;
  let activityId: string;
  let workoutId: string;

  beforeAll(async () => {
    admin = await resetTestDb();
    context = testContext(USER_A);
    otherContext = testContext(USER_B);
    await admin`
      INSERT INTO exercises (slug, name, tracking_type, category, primary_muscles) VALUES
        ('squat', 'Squat', 'weight_reps', 'strength', '{quadriceps}')`;
  });

  afterAll(async () => {
    await admin.end();
    await context.db.$client.end();
    await otherContext.db.$client.end();
  });

  beforeEach(async () => {
    await admin`DELETE FROM garmin_activities`;
    await admin`DELETE FROM garmin_days`;
    await admin`DELETE FROM garmin_connections`;
    await admin`DELETE FROM body_measurements`;
    await admin`DELETE FROM sessions`;
    workoutId = uuidv7();
    const itemId = uuidv7();
    await admin`
      INSERT INTO sessions (id, user_id, name, started_at, ended_at, device_id)
      VALUES (${workoutId}, ${USER_A}, 'Legs', ${START.toISOString()}, ${minute(50).toISOString()}, 'phone')`;
    await admin`
      INSERT INTO session_exercises (id, user_id, session_id, exercise_id, position, device_id)
      SELECT ${itemId}, ${USER_A}, ${workoutId}, id, 0, 'phone' FROM exercises WHERE slug = 'squat'`;
    await admin`
      INSERT INTO sets (id, user_id, session_exercise_id, set_index, kind, weight, reps, completed_at)
      VALUES (${uuidv7(minute(10).getTime())}, ${USER_A}, ${itemId}, 0, 'working', '225', 5, ${minute(10).toISOString()})`;
    const samples = JSON.stringify([
      [60, 100, null],
      [300, 120, null],
      [600, 140, null],
      [1200, 90, null],
    ]);
    const [row] = await admin`
      INSERT INTO garmin_activities
        (user_id, activity_id, kind, started_at, duration_seconds, average_heart_rate, max_heart_rate, calories, device_name, samples)
      VALUES (${USER_A}, '1', 'strength', ${START.toISOString()}, 3000, 118, 152, 342, 'CIRQA', ${samples}::text::jsonb)
      RETURNING id`;
    activityId = row?.id;
  });

  async function connect(shared: boolean) {
    await admin`
      INSERT INTO garmin_connections (user_id, garmin_user_id, access_token_enc, claude_consent_at)
      VALUES (${USER_A}, 'garmin-user', 'sealed-token', ${shared ? new Date().toISOString() : null})`;
  }

  it("shows the connection without its token, sharing or not", async () => {
    expect(await getGarminStatus(context)).toEqual({ connected: false });
    await connect(false);
    const status = await getGarminStatus(context);
    expect(status).toMatchObject({
      connected: true,
      device: "Garmin CIRQA",
      sharedWithClaude: false,
    });
    expect(JSON.stringify(status)).not.toMatch(/sealed|garmin-user/);
  });

  it("refuses every read and write of Garmin data until the user shares it", async () => {
    await connect(false);
    for (const call of [
      () => getReadiness(context),
      () => getGarminActivities(context, {}),
      () => getWorkoutHeartRate(context, { workoutId }),
      () => setGarminActivityWorkoutTool(context, { activityId, workoutId }),
      () => removeGarminActivityTool(context, { activityId, dryRun: false }),
    ]) {
      await expect(call()).rejects.toThrow(/hasn't shared/);
    }
  });

  it("matches a workout and splits its heart rate by lift", async () => {
    await connect(true);
    expect(await getWorkoutHeartRate(context, { workoutId })).toMatchObject({
      heartRate: {
        source: "Garmin CIRQA",
        averageHeartRate: 118,
        maxHeartRate: 152,
        lifts: [{ exercise: "Squat", average: 120, max: 140 }],
      },
    });
    expect((await getGarminActivities(context, {})).activities).toMatchObject([
      { id: activityId, type: "Strength", workoutId },
    ]);
  });

  it("previews and then takes an activity off its workout, and removes it", async () => {
    await connect(true);
    await getGarminActivities(context, {});
    const linked = async () => (await getGarminActivities(context, {})).activities[0]?.workoutId;
    const off = { activityId, workoutId: null };
    expect(await setGarminActivityWorkoutTool(context, { ...off, dryRun: true })).toMatchObject({
      dryRun: true,
      activity: { workoutId: null },
    });
    expect(await linked()).toBe(workoutId);
    await setGarminActivityWorkoutTool(context, off);
    expect(await linked()).toBeNull();
    // Previews unless told otherwise.
    expect(await removeGarminActivityTool(context, { activityId })).toMatchObject({ dryRun: true });
    expect((await getGarminActivities(context, {})).activities).toHaveLength(1);
    await removeGarminActivityTool(context, { activityId, dryRun: false });
    expect((await getGarminActivities(context, {})).activities).toHaveLength(0);
  });

  it("keeps one user's Garmin data from another", async () => {
    await connect(true);
    await admin`
      INSERT INTO garmin_connections (user_id, garmin_user_id, claude_consent_at)
      VALUES (${USER_B}, 'other', now())`;
    expect((await getGarminActivities(otherContext, {})).activities).toEqual([]);
    await expect(getWorkoutHeartRate(otherContext, { workoutId })).rejects.toThrow(/not found/);
    await expect(
      removeGarminActivityTool(otherContext, { activityId, dryRun: false }),
    ).rejects.toThrow(/not found/);
  });

  it("reads today's readiness in the user's own day", async () => {
    await connect(true);
    const today = new Date().toISOString().slice(0, 10);
    await admin`UPDATE users SET time_zone = 'UTC' WHERE id = ${USER_A}`;
    await admin`
      INSERT INTO garmin_days (user_id, day, sleep_seconds, hrv)
      VALUES (${USER_A}, ${today}, 25200, 50)`;
    expect(await getReadiness(context)).toMatchObject({
      today,
      source: "Garmin CIRQA",
      readiness: { status: "learning", day: 1 },
    });
  });

  it("changes switches, and can only stop sharing", async () => {
    await connect(true);
    const preview = await updateGarminSettings(context, { readiness: false, dryRun: true });
    expect(preview).toMatchObject({ dryRun: true, readiness: false });
    expect(await getGarminStatus(context)).toMatchObject({ readiness: true });
    // A personal key's next pull starts over, for the history of what was turned on (#972).
    await admin`UPDATE garmin_connections SET pulled_at = now()`;
    await updateGarminSettings(context, { cardioTypes: ["walk", "run"], shareWithClaude: false });
    expect(await getGarminStatus(context)).toMatchObject({
      cardioTypes: ["run", "walk"],
      sharedWithClaude: false,
    });
    expect(await admin`SELECT pulled_at FROM garmin_connections`).toEqual([{ pulled_at: null }]);
    await expect(updateGarminSettings(context, {})).rejects.toThrow(/Nothing to change/);
  });

  it("leaves Garmin weigh-ins out of body measurements and the profile until shared", async () => {
    await connect(false);
    await logBodyMeasurement(context, {
      kind: "bodyweight",
      value: 180,
      measuredAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    });
    await admin`
      INSERT INTO body_measurements (id, user_id, kind, value, unit, measured_at, device_id)
      VALUES (${uuidv7()}, ${USER_A}, 'bodyweight', '190', 'lb', ${minute(0).toISOString()}, 'garmin')`;
    const entries = async () =>
      (await getBodyMeasurements(context, {})).measurements.flatMap((series) => series.entries);
    expect((await entries()).map((entry) => entry.value)).toEqual([180]);
    // Logging again re-reads the latest weigh-in for the profile: not Garmin's.
    const logged = await logBodyMeasurement(context, {
      kind: "bodyweight",
      value: 181,
      measuredAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    });
    expect(logged.currentBodyweight).toBe(181);
    await admin`UPDATE garmin_connections SET claude_consent_at = now()`;
    expect((await entries()).at(-1)).toMatchObject({ value: 190, source: "Garmin" });
    const v1 = await v1BodyMeasurements(context, { kinds: ["bodyweight"] });
    expect(v1.measurements[0]?.latest).toMatchObject({ value: 190, source: "Garmin" });
  });
});
