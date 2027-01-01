import { describe, expect, it } from "vitest";
import { predictOneRepMaxNow } from "../../history/predicted-one-rep-max";
import { uuidv7 } from "../../uuid";
import {
  type SnapshotTables,
  buildWidgetSnapshot,
  snapshotOverview,
  widgetSnapshotSchema,
} from "../snapshot";

// A Wednesday, local time.
const NOW = new Date(2026, 6, 15, 9);
const at = (day: number, hour = 8) => new Date(2026, 6, day, hour);
const row = <T>(values: object) =>
  ({
    id: uuidv7(),
    deletedAt: null,
    updatedAt: at(1),
    createdAt: at(1),
    deviceId: "phone",
    serverSeq: 1,
    ...values,
  }) as T;
type Row<K extends keyof SnapshotTables> = SnapshotTables[K] extends readonly (infer R)[]
  ? R
  : never;

const routine = (name: string, values: object = {}) =>
  row<Row<"routines">>({ name, position: 0, kind: "strength", iconColor: "blue", ...values });
const push = routine("Push", { position: 1 });
const pull = routine("Pull", { iconColor: "teal" });
const session = (day: number, values: object = {}) =>
  row<Row<"sessions">>({
    routineId: push.id,
    startedAt: at(day),
    endedAt: at(day, 9),
    ...values,
  });

function tables(values: Partial<SnapshotTables> = {}): SnapshotTables {
  return {
    settings: { units: "lb", weekStart: 1, weeklyWorkoutGoal: 4 },
    sessions: [],
    sessionExercises: [],
    sets: [],
    exercises: [],
    programs: [],
    programRoutines: [],
    routines: [push, pull],
    bodyMeasurements: [],
    sickDays: [],
    ...values,
  };
}
const overview = (values?: Partial<SnapshotTables>) => snapshotOverview(tables(values), NOW);

function program(mode: "weekly" | "sequence", steps: { routineId: string | null; day?: number }[]) {
  const active = row<Row<"programs">>({ mode, isActive: true, name: "PPL" });
  return {
    programs: [active],
    programRoutines: steps.map(({ routineId, day }, position) =>
      row<Row<"programRoutines">>({
        programId: active.id,
        routineId,
        position,
        weekday: day ?? null,
      }),
    ),
  };
}

describe("the widget snapshot", () => {
  it("holds nobody's data when signed out", () => {
    const snapshot = widgetSnapshotSchema.parse(buildWidgetSnapshot({ account: null, now: NOW }));
    expect(snapshot).toMatchObject({
      signedIn: false,
      active: null,
      routines: [],
      bodyweight: null,
    });
  });

  it("matches its schema for a new account", () => {
    const account = { overview: overview(), active: null };
    const snapshot = widgetSnapshotSchema.parse(buildWidgetSnapshot({ account, now: NOW }));
    expect(snapshot).toMatchObject({ signedIn: true, upNextByDay: [], e1rmByLift: [] });
  });

  it("lists the next 7 days of a weekly program, rest days included", () => {
    const { upNextByDay } = overview(
      program("weekly", [
        { routineId: push.id, day: 3 },
        { routineId: pull.id, day: 5 },
      ]),
    );
    expect(upNextByDay.map((entry) => entry.day)).toEqual([
      "2026-07-15",
      "2026-07-16",
      "2026-07-17",
      "2026-07-18",
      "2026-07-19",
      "2026-07-20",
      "2026-07-21",
    ]);
    expect(upNextByDay.map((entry) => entry.isRestDay)).toEqual([
      false,
      true,
      false,
      true,
      true,
      true,
      true,
    ]);
    expect(upNextByDay[0]).toMatchObject({ routineName: "Push", color: "blue", doneToday: false });
    expect(upNextByDay[1]).toMatchObject({ routineName: "Pull", scheduledFor: "2026-07-17" });
  });

  it("shows today's workout as done, not as a rest day", () => {
    const { upNextByDay } = overview({
      ...program("weekly", [
        { routineId: push.id, day: 3 },
        { routineId: pull.id, day: 5 },
      ]),
      sessions: [session(15)],
    });
    expect(upNextByDay[0]).toMatchObject({
      routineName: "Pull",
      isRestDay: false,
      doneToday: true,
    });
  });

  it("follows a sequence on from the last workout", () => {
    const { upNextByDay } = overview({
      ...program("sequence", [{ routineId: push.id }, { routineId: pull.id }]),
      sessions: [session(14)],
    });
    expect(upNextByDay).toHaveLength(7);
    expect(new Set(upNextByDay.map((entry) => entry.routineName))).toEqual(new Set(["Pull"]));
  });

  it("lists routines to start in order: no warm-ups, one-offs or deleted ones", () => {
    const { routines } = overview({
      routines: [
        push,
        pull,
        routine("Shoulder prep", { kind: "warmup" }),
        routine("Hotel", { oneOff: true }),
        routine("Old", { deletedAt: at(2) }),
      ],
    });
    expect(routines).toEqual([
      { id: pull.id, name: "Pull" },
      { id: push.id, name: "Push" },
    ]);
  });

  it("counts this week's finished workouts toward the ring", () => {
    const { weekRing, streak } = overview({
      sessions: [session(12), session(13), session(14), session(15, { endedAt: null })],
    });
    expect(weekRing).toEqual({ done: 2, goal: 4, weekEndsAt: at(20, 0).toISOString() });
    expect(streak.weeks).toBeGreaterThan(0);
  });

  it("gives each lift with history its exercise page's 1RM", () => {
    const bench = row<Row<"exercises">>({
      slug: "bench-press",
      name: "Bench Press",
      aliases: ["bench"],
      category: "strength",
      trackingType: "weight_reps",
    });
    const unused = row<Row<"exercises">>({ ...bench, id: uuidv7(), slug: "squat" });
    const done = session(13);
    const item = row<Row<"sessionExercises">>({ sessionId: done.id, exerciseId: bench.id });
    const set = {
      weight: 185,
      reps: 5,
      rpe: null,
      kind: "working",
      completedAt: at(13),
    };
    const { e1rmByLift } = overview({
      exercises: [bench, unused],
      sessions: [done],
      sessionExercises: [item],
      sets: [
        row<Row<"sets">>({ ...set, weight: "185", sessionExerciseId: item.id, supersedesId: null }),
      ],
    });
    const page = predictOneRepMaxNow([{ ...set, sessionId: done.id }], NOW);
    expect(e1rmByLift).toEqual([
      { slug: "bench-press", name: "Bench Press", aliases: ["bench"], e1rm: page?.value },
    ]);
  });

  it("gives the latest weigh-in and 30 days of them, in the user's unit, with their source", () => {
    const weighIn = (measuredAt: Date, value: string, values: object = {}) =>
      row<Row<"bodyMeasurements">>({
        kind: "bodyweight",
        value,
        unit: "lb",
        measuredAt,
        ...values,
      });
    const { bodyweight } = overview({
      bodyMeasurements: [
        weighIn(at(14), "180"),
        weighIn(new Date(2026, 4, 1), "190"),
        weighIn(at(10), "81.65", { unit: "kg", deviceId: "garmin" }),
        weighIn(at(12), "500", { deletedAt: at(12) }),
      ],
    });
    expect(bodyweight?.latest).toEqual({
      value: 180,
      source: null,
      measuredAt: at(14).toISOString(),
    });
    expect(bodyweight?.points.map((point) => point.day)).toEqual(["2026-07-10", "2026-07-14"]);
    expect(bodyweight?.points[0]?.value).toBeCloseTo(180, 0);
    expect(bodyweight?.points[0]?.source).toBeTruthy();
  });
});
