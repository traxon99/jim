import { resetTestDb } from "@/lib/test/test-db";
import { uuidv7 } from "@jim/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";

let claimsSub: string = USER_A;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: claimsSub } } }) },
  }),
}));

const { MAX_ENTITY_BYTES, MAX_PUSH_MUTATIONS, POST } = await import("../route");

function push(mutations: unknown[]) {
  return POST(
    new Request("http://localhost/api/sync/push", {
      method: "POST",
      body: JSON.stringify({ mutations }),
    }),
  );
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/sync/push", () => {
  let admin: postgres.Sql;
  let exerciseId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();

    await admin`INSERT INTO auth.users (id, email) VALUES (${USER_A}, 'a@example.com'), (${USER_B}, 'b@example.com')`;
    await admin`INSERT INTO public.users (id, email) VALUES (${USER_A}, 'a@example.com'), (${USER_B}, 'b@example.com')`;
    const [exercise] = await admin<{ id: string }[]>`
      INSERT INTO exercises (slug, name, tracking_type, primary_muscles)
      VALUES ('bench-press', 'Bench Press', 'weight_reps', '{chest}')
      RETURNING id
    `;
    // biome-ignore lint/style/noNonNullAssertion: just inserted
    exerciseId = exercise!.id;
  }, 30_000);

  afterAll(async () => {
    await admin.end();
  });

  beforeEach(() => {
    claimsSub = USER_A;
  });

  it("applies a routine mutation and reports it as applied", async () => {
    const routineId = uuidv7();
    const now = new Date().toISOString();
    const response = await push([
      {
        id: uuidv7(),
        table: "routines",
        entity: {
          id: routineId,
          name: "Push Day",
          notes: null,
          position: 0,
          folder: null,
          updatedAt: now,
          deviceId: "device-a",
          deletedAt: null,
        },
      },
    ]);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results).toEqual([{ id: body.results[0].id, status: "applied" }]);

    const [row] = await admin<{ name: string; user_id: string }[]>`
      SELECT name, user_id FROM routines WHERE id = ${routineId}
    `;
    expect(row?.name).toBe("Push Day");
    expect(row?.user_id).toBe(USER_A);
  });

  it("applies a gym, then a later edit and tombstone (issue #451)", async () => {
    const gymId = uuidv7();
    const created = new Date("2026-10-09T10:00:00Z");
    const gym = {
      id: gymId,
      name: "Iron Temple",
      address: "1 Main St",
      notes: null,
      isDefault: true,
      position: 0,
      createdAt: created.toISOString(),
      updatedAt: created.toISOString(),
      deviceId: "device-a",
      deletedAt: null,
    };
    const later = new Date("2026-10-09T11:00:00Z").toISOString();
    const body = await (
      await push([
        { id: uuidv7(), table: "gyms", entity: gym },
        {
          id: uuidv7(),
          table: "gyms",
          entity: {
            ...gym,
            name: "Iron Temple Downtown",
            isDefault: false,
            updatedAt: later,
            deletedAt: later,
          },
        },
      ])
    ).json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);

    const [row] = await admin<
      { name: string; user_id: string; is_default: boolean; deleted_at: string | null }[]
    >`SELECT name, user_id, is_default, deleted_at FROM gyms WHERE id = ${gymId}`;
    expect(row).toMatchObject({ name: "Iron Temple Downtown", user_id: USER_A, is_default: false });
    expect(row?.deleted_at).not.toBeNull();
  });

  it("applies a sick day and its later unmark (issue #779)", async () => {
    const id = uuidv7();
    const created = new Date("2026-11-09T10:00:00Z").toISOString();
    const sickDay = {
      id,
      userId: USER_A,
      day: "2026-11-09",
      note: "flu",
      createdAt: created,
      updatedAt: created,
      deviceId: "device-a",
      deletedAt: null,
    };
    const later = new Date("2026-11-09T11:00:00Z").toISOString();
    const body = await (
      await push([
        { id: uuidv7(), table: "sickDays", entity: sickDay },
        {
          id: uuidv7(),
          table: "sickDays",
          entity: { ...sickDay, updatedAt: later, deletedAt: later },
        },
      ])
    ).json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
    const [row] = await admin<{ day: string; note: string; deleted_at: string | null }[]>`
      SELECT to_char(day, 'YYYY-MM-DD') AS day, note, deleted_at FROM sick_days WHERE id = ${id}`;
    expect(row).toMatchObject({ day: "2026-11-09", note: "flu" });
    expect(row?.deleted_at).not.toBeNull();
  });

  it("applies a gym's coordinates and clears them on a later edit (issue #462)", async () => {
    const gymId = uuidv7();
    const created = new Date("2026-10-11T10:00:00Z").toISOString();
    const gym = {
      id: gymId,
      name: "Gold's",
      address: "360 Hampton Dr",
      latitude: 33.9971,
      longitude: -118.4719,
      notes: null,
      isDefault: true,
      position: 0,
      createdAt: created,
      updatedAt: created,
      deviceId: "device-a",
      deletedAt: null,
    };
    await push([{ id: uuidv7(), table: "gyms", entity: gym }]);
    const select = () =>
      admin<{ latitude: number | null; longitude: number | null }[]>`
        SELECT latitude, longitude FROM gyms WHERE id = ${gymId}`;
    expect((await select())[0]).toEqual({ latitude: 33.9971, longitude: -118.4719 });

    const later = new Date("2026-10-11T11:00:00Z").toISOString();
    await push([
      {
        id: uuidv7(),
        table: "gyms",
        entity: { ...gym, address: "Typed", latitude: null, longitude: null, updatedAt: later },
      },
    ]);
    expect((await select())[0]).toEqual({ latitude: null, longitude: null });
  });

  it("applies an exercise's machine details and gym (issue #450)", async () => {
    const gymId = uuidv7();
    const exerciseRowId = uuidv7();
    const now = new Date().toISOString();
    const body = await (
      await push([
        {
          id: uuidv7(),
          table: "gyms",
          entity: {
            id: gymId,
            name: "Garage",
            address: null,
            notes: null,
            isDefault: true,
            position: 0,
            createdAt: now,
            updatedAt: now,
            deviceId: "device-a",
            deletedAt: null,
          },
        },
        {
          id: uuidv7(),
          table: "exercises",
          entity: {
            id: exerciseRowId,
            slug: "lat-pulldown",
            name: "Lat Pulldown",
            aliases: [],
            primaryMuscles: ["lats"],
            secondaryMuscles: [],
            equipment: "cable",
            mechanic: null,
            force: null,
            level: null,
            trackingType: "weight_reps",
            category: "strength",
            instructions: [],
            imageUrls: [],
            videoUrl: null,
            machineBrand: "Life Fitness",
            machineModel: "Signature",
            pulleyType: "double",
            gymId,
            isArchived: false,
            createdAt: now,
            updatedAt: now,
            deviceId: "device-a",
          },
        },
      ])
    ).json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
    const [row] = await admin<
      { machine_brand: string; machine_model: string; pulley_type: string; gym_id: string }[]
    >`SELECT machine_brand, machine_model, pulley_type, gym_id FROM exercises WHERE id = ${exerciseRowId}`;
    expect(row).toEqual({
      machine_brand: "Life Fitness",
      machine_model: "Signature",
      pulley_type: "double",
      gym_id: gymId,
    });
  });

  it("is idempotent: replaying the same mutation id is a no-op the second time", async () => {
    const routineId = uuidv7();
    const mutationId = uuidv7();
    const mutation = {
      id: mutationId,
      table: "routines",
      entity: {
        id: routineId,
        name: "Pull Day",
        notes: null,
        position: 0,
        folder: null,
        updatedAt: new Date().toISOString(),
        deviceId: "device-a",
        deletedAt: null,
      },
    };

    const first = await (await push([mutation])).json();
    const second = await (await push([mutation])).json();
    expect(first.results[0].status).toBe("applied");
    expect(second.results[0].status).toBe("duplicate");

    const rows = await admin`SELECT id FROM routines WHERE id = ${routineId}`;
    expect(rows).toHaveLength(1);
  });

  it("converges to the later updatedAt regardless of push order (LWW)", async () => {
    const routineId = uuidv7();
    const earlier = new Date("2026-01-01T00:00:00Z").toISOString();
    const later = new Date("2026-01-02T00:00:00Z").toISOString();

    const olderEdit = {
      id: uuidv7(),
      table: "routines",
      entity: {
        id: routineId,
        name: "From device A (older)",
        notes: null,
        position: 0,
        folder: null,
        updatedAt: earlier,
        deviceId: "device-a",
        deletedAt: null,
      },
    };
    const newerEdit = {
      id: uuidv7(),
      table: "routines",
      entity: {
        id: routineId,
        name: "From device B (newer)",
        notes: null,
        position: 0,
        folder: null,
        updatedAt: later,
        deviceId: "device-b",
        deletedAt: null,
      },
    };

    // Newer edit arrives first, older edit arrives second — order must not matter.
    await push([newerEdit]);
    await push([olderEdit]);

    const [row] = await admin<
      { name: string }[]
    >`SELECT name FROM routines WHERE id = ${routineId}`;
    expect(row?.name).toBe("From device B (newer)");
  });

  it("reports a losing LWW edit as stale and re-sends the winner on the next pull (#490)", async () => {
    const routineId = uuidv7();
    const edit = (name: string, updatedAt: string, deviceId: string) => ({
      id: uuidv7(),
      table: "routines",
      entity: {
        id: routineId,
        name,
        notes: null,
        position: 0,
        folder: null,
        updatedAt,
        deviceId,
        deletedAt: null,
      },
    });

    const first = await (await push([edit("From MCP", "2026-02-02T00:00:00Z", "mcp")])).json();
    expect(first.results[0].status).toBe("applied");
    const [before] = await admin<{ server_seq: string }[]>`
      SELECT server_seq FROM routines WHERE id = ${routineId}
    `;

    const losing = await (
      await push([edit("From a slow phone clock", "2026-02-01T23:59:30Z", "device-a")])
    ).json();
    expect(losing.results[0].status).toBe("stale");

    const [after] = await admin<{ name: string; server_seq: string }[]>`
      SELECT name, server_seq FROM routines WHERE id = ${routineId}
    `;
    expect(after?.name).toBe("From MCP");
    // A fresh seq puts the winning row past the phone's cursor, so its next pull repairs it.
    expect(Number(after?.server_seq)).toBeGreaterThan(Number(before?.server_seq));
  });

  it("stores and updates a routine exercise's custom progression rule (issue #255)", async () => {
    const routineId = uuidv7();
    const itemId = uuidv7();
    const routine = {
      id: routineId,
      name: "GZCLP A1",
      notes: null,
      position: 0,
      folder: null,
      iconShape: "square",
      iconColor: "blue",
      kind: "strength",
      warmupRoutineId: null,
      warmupMinutes: null,
      updatedAt: new Date("2026-03-01T00:00:00Z").toISOString(),
      deviceId: "device-a",
      deletedAt: null,
    };
    const item = (rule: unknown, at: string) => ({
      id: uuidv7(),
      table: "routineExercises",
      entity: {
        id: itemId,
        routineId,
        exerciseId,
        position: 0,
        targetSets: 5,
        targetRepsLow: 3,
        targetRepsHigh: 3,
        progressionRule: rule,
        updatedAt: at,
        deviceId: "device-a",
        deletedAt: null,
      },
    });
    const t1 = { type: "linear", increment: 10, stages: [{ sets: 5, reps: 3 }] };
    await push([
      { id: uuidv7(), table: "routines", entity: routine },
      item(t1, "2026-03-01T00:00:00Z"),
    ]);
    const read = async () =>
      (
        await admin<{ progression_rule: unknown }[]>`
          SELECT progression_rule FROM routine_exercises WHERE id = ${itemId}
        `
      )[0]?.progression_rule;
    expect(await read()).toEqual(t1);

    await push([item(null, "2026-03-02T00:00:00Z")]);
    expect(await read()).toBeNull();
  });

  it("applies warm-up routines, the link to them, and hold-time targets (issue #59)", async () => {
    const warmupId = uuidv7();
    const legDayId = uuidv7();
    const itemId = uuidv7();
    const now = new Date("2026-02-01T00:00:00Z").toISOString();
    const routineEntity = {
      notes: null,
      position: 0,
      folder: null,
      iconShape: "square",
      iconColor: "blue",
      updatedAt: now,
      deviceId: "device-a",
      deletedAt: null,
    };

    const response = await push([
      {
        id: uuidv7(),
        table: "routines",
        entity: {
          ...routineEntity,
          id: warmupId,
          name: "Leg warm-up",
          kind: "warmup",
          warmupRoutineId: null,
          warmupMinutes: 10,
        },
      },
      {
        id: uuidv7(),
        table: "routineExercises",
        entity: {
          id: itemId,
          routineId: warmupId,
          exerciseId,
          position: 0,
          targetSets: 2,
          targetDurationSeconds: 30,
          updatedAt: now,
          deviceId: "device-a",
          deletedAt: null,
        },
      },
      {
        id: uuidv7(),
        table: "routines",
        entity: {
          ...routineEntity,
          id: legDayId,
          name: "Leg day",
          kind: "strength",
          warmupRoutineId: warmupId,
          warmupMinutes: null,
        },
      },
    ]);
    const body = await response.json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual([
      "applied",
      "applied",
      "applied",
    ]);

    const rows = await admin<
      {
        id: string;
        kind: string;
        warmup_routine_id: string | null;
        warmup_minutes: number | null;
      }[]
    >`SELECT id, kind, warmup_routine_id, warmup_minutes FROM routines WHERE id IN (${warmupId}, ${legDayId})`;
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(warmupId)).toMatchObject({ kind: "warmup", warmup_minutes: 10 });
    expect(byId.get(legDayId)).toMatchObject({ kind: "strength", warmup_routine_id: warmupId });

    const [item] = await admin<{ target_duration_seconds: number }[]>`
      SELECT target_duration_seconds FROM routine_exercises WHERE id = ${itemId}
    `;
    expect(item?.target_duration_seconds).toBe(30);

    // Unlinking the warm-up is an ordinary LWW edit.
    await push([
      {
        id: uuidv7(),
        table: "routines",
        entity: {
          ...routineEntity,
          id: legDayId,
          name: "Leg day",
          kind: "strength",
          warmupRoutineId: null,
          warmupMinutes: null,
          updatedAt: new Date("2026-02-02T00:00:00Z").toISOString(),
        },
      },
    ]);
    const [unlinked] = await admin<{ warmup_routine_id: string | null }[]>`
      SELECT warmup_routine_id FROM routines WHERE id = ${legDayId}
    `;
    expect(unlinked?.warmup_routine_id).toBeNull();
  });

  it("applies a session's gym (issue #454)", async () => {
    const gymId = uuidv7();
    const sessionId = uuidv7();
    const now = new Date().toISOString();
    const body = await (
      await push([
        {
          id: uuidv7(),
          table: "gyms",
          entity: {
            id: gymId,
            name: "Garage",
            address: null,
            notes: null,
            isDefault: true,
            position: 0,
            createdAt: now,
            updatedAt: now,
            deviceId: "device-a",
            deletedAt: null,
          },
        },
        {
          id: uuidv7(),
          table: "sessions",
          entity: {
            id: sessionId,
            routineId: null,
            name: null,
            endedAt: null,
            notes: null,
            bodyweight: null,
            intensity: "push",
            gymId,
            deviceId: "device-a",
            updatedAt: now,
            deletedAt: null,
          },
        },
      ])
    ).json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
    const [row] = await admin<{ gym_id: string }[]>`
      SELECT gym_id FROM sessions WHERE id = ${sessionId}`;
    expect(row?.gym_id).toBe(gymId);
  });

  it("saves a workout exercise's added and swiped-away set rows (issue #803)", async () => {
    const sessionId = uuidv7();
    const sessionExerciseId = uuidv7();
    const now = Date.now();
    const sessionExercise = (at: number, plan: object) => ({
      id: uuidv7(),
      table: "sessionExercises",
      entity: {
        id: sessionExerciseId,
        sessionId,
        exerciseId,
        position: 0,
        supersetGroup: null,
        notes: null,
        ...plan,
        updatedAt: new Date(at).toISOString(),
        deviceId: "device-a",
        deletedAt: null,
      },
    });
    const body = await (
      await push([
        {
          id: uuidv7(),
          table: "sessions",
          entity: {
            id: sessionId,
            routineId: null,
            name: null,
            endedAt: null,
            notes: null,
            bodyweight: null,
            intensity: null,
            deviceId: "device-a",
            updatedAt: new Date(now).toISOString(),
            deletedAt: null,
          },
        },
        sessionExercise(now, { addedSets: 2, skippedSetIndices: [1, 3] }),
      ])
    ).json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
    const [saved] = await admin<{ added_sets: number; skipped_set_indices: number[] }[]>`
      SELECT added_sets, skipped_set_indices FROM session_exercises WHERE id = ${sessionExerciseId}`;
    expect(saved).toEqual({ added_sets: 2, skipped_set_indices: [1, 3] });

    await push([sessionExercise(now + 1000, { addedSets: 2, skippedSetIndices: null })]);
    const [cleared] = await admin<{ skipped_set_indices: number[] | null }[]>`
      SELECT skipped_set_indices FROM session_exercises WHERE id = ${sessionExerciseId}`;
    expect(cleared?.skipped_set_indices).toBeNull();
  });

  it("stores the PRP suggestion on a workout exercise (issue #906)", async () => {
    const sessionId = uuidv7();
    const sessionExerciseId = uuidv7();
    const now = new Date().toISOString();
    const dprSuggestion = {
      call: "increase",
      weight: 190,
      targetReps: 6,
      rpeCap: 8,
      repRange: { low: 6, high: 10 },
      preset: "moderate",
      version: 1,
    };
    const body = await (
      await push([
        {
          id: uuidv7(),
          table: "sessions",
          entity: {
            id: sessionId,
            routineId: null,
            name: null,
            endedAt: null,
            notes: null,
            bodyweight: null,
            intensity: null,
            deviceId: "device-a",
            updatedAt: now,
            deletedAt: null,
          },
        },
        {
          id: uuidv7(),
          table: "sessionExercises",
          entity: {
            id: sessionExerciseId,
            sessionId,
            exerciseId,
            position: 0,
            supersetGroup: null,
            notes: null,
            dprSuggestion,
            updatedAt: now,
            deviceId: "device-a",
            deletedAt: null,
          },
        },
      ])
    ).json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied"]);
    const [saved] = await admin<{ dpr_suggestion: unknown }[]>`
      SELECT dpr_suggestion FROM session_exercises WHERE id = ${sessionExerciseId}`;
    expect(saved?.dpr_suggestion).toEqual(dprSuggestion);
  });

  it("logs a full workout (session + session_exercise + set) in one batch", async () => {
    const sessionId = uuidv7();
    const sessionExerciseId = uuidv7();
    const setId = uuidv7();
    const now = new Date().toISOString();

    const response = await push([
      {
        id: uuidv7(),
        table: "sessions",
        entity: {
          id: sessionId,
          routineId: null,
          name: null,
          endedAt: null,
          notes: null,
          bodyweight: null,
          intensity: null,
          deviceId: "device-a",
          updatedAt: now,
          deletedAt: null,
        },
      },
      {
        id: uuidv7(),
        table: "sessionExercises",
        entity: {
          id: sessionExerciseId,
          sessionId,
          exerciseId,
          position: 0,
          supersetGroup: null,
          notes: null,
          updatedAt: now,
          deviceId: "device-a",
          deletedAt: null,
        },
      },
      {
        id: uuidv7(),
        table: "sets",
        entity: {
          id: setId,
          sessionExerciseId,
          setIndex: 0,
          kind: "working",
          weight: "225.00",
          reps: 5,
          durationSeconds: null,
          distance: null,
          // A GPS run's miles (#1040) reach Postgres like every other column.
          splitSeconds: [540, 530],
          rpe: null,
          rir: null,
          restSeconds: null,
          restTargetSeconds: null,
          completedAt: now,
          supersedesId: null,
          deletedAt: null,
        },
      },
    ]);

    const body = await response.json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual([
      "applied",
      "applied",
      "applied",
    ]);

    const [set] = await admin<{ weight: string; reps: number; split_seconds: number[] }[]>`
      SELECT weight, reps, split_seconds FROM sets WHERE id = ${setId}
    `;
    expect(set).toMatchObject({ weight: "225.00", reps: 5, split_seconds: [540, 530] });
  });

  it("stamps every pushed row with the verified session's user id, never a client-supplied one", async () => {
    claimsSub = USER_A;
    const routineId = uuidv7();
    await push([
      {
        id: uuidv7(),
        table: "routines",
        // A malicious or buggy client claiming to be someone else — the
        // route must ignore any userId the payload might carry and use
        // only the id verified by getClaims().
        entity: {
          id: routineId,
          userId: USER_B,
          name: "User A's routine",
          notes: null,
          position: 0,
          folder: null,
          updatedAt: new Date().toISOString(),
          deviceId: "device-a",
          deletedAt: null,
        },
      },
    ]);

    const [row] = await admin<{ user_id: string }[]>`
      SELECT user_id FROM routines WHERE id = ${routineId}
    `;
    expect(row?.user_id).toBe(USER_A);
  });

  it("refuses an oversized push without applying any of it (#536)", async () => {
    const tooMany = Array.from({ length: MAX_PUSH_MUTATIONS + 1 }, () => ({
      id: uuidv7(),
      table: "routines",
      entity: { id: uuidv7() },
    }));
    expect((await push(tooMany)).status).toBe(413);

    const huge = {
      id: uuidv7(),
      table: "routines",
      entity: { id: uuidv7(), notes: "x".repeat(MAX_ENTITY_BYTES) },
    };
    expect((await push([huge])).status).toBe(413);
  });

  it("prunes this user's idempotency ledger rows older than the retention (#536)", async () => {
    const oldId = uuidv7();
    const otherUsersOldId = uuidv7();
    await admin`
      INSERT INTO sync_mutations (id, user_id, applied_at) VALUES
        (${oldId}, ${USER_A}, now() - interval '400 days'),
        (${otherUsersOldId}, ${USER_B}, now() - interval '400 days')
    `;
    const routineId = uuidv7();
    await push([
      {
        id: uuidv7(),
        table: "routines",
        entity: {
          id: routineId,
          name: "Ledger",
          notes: null,
          position: 0,
          folder: null,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          deviceId: "test",
          deletedAt: null,
        },
      },
    ]);
    const left =
      await admin`SELECT id FROM sync_mutations WHERE id IN (${oldId}, ${otherUsersOldId})`;
    expect(left.map((row) => row.id)).toEqual([otherUsersOldId]);
  });
});
