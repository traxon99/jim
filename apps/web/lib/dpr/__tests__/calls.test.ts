import { type InjuryExerciseRule, ROLLING_PHASE_END, dayKey, uuidv7 } from "@jim/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type DprBlockLiftRow,
  type DprBlockRow,
  type ExerciseRow,
  type ProgramRow,
  type RoutineExerciseRow,
  type RoutineRow,
  type SetRow,
  createTestDb,
} from "../../db/schema";
import { completeSet, updateSetCalibration } from "../../sessions/set-actions";
import { DEFAULT_SETTINGS } from "../../settings/defaults";
import { buildPreWorkoutRows, formatPlan } from "../../workout/pre-workout-preview";
import {
  type DprCallInfo,
  type DprContext,
  buildDprContext,
  dprBadge,
  dprCalibrationLine,
  dprCalibrationOrdinal,
  dprCallCounts,
  dprCallFor,
  dprCallSummary,
  dprCallsForRoutine,
  dprGoalLine,
  dprLiftGoal,
  dprRepsFallback,
  dprRepsPlaceholder,
  dprTargetLine,
  dprVolumeLine,
  dprVolumeSets,
  dprWeightPlaceholder,
  dprWhyLine,
  dprWorkoutVolumeSets,
  formatRepRange,
  needsRpeNudge,
} from "../calls";
import { loadDprSnapshot } from "../data";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const BENCH = "bench";
const SQUAT = "squat";
const ROW = "row";
const DAY_MS = 24 * 60 * 60 * 1000;

let testDb: ReturnType<typeof createTestDb>;

beforeEach(async () => {
  testDb = createTestDb(`jim-test-${crypto.randomUUID()}`);
  // The lifts' routine sets 6–8, so their history keys there whatever their profile.
  await testDb.routines.put({
    id: "routine",
    userId: USER_ID,
    name: "Full body",
    updatedAt: new Date(0),
    deletedAt: null,
  } as RoutineRow);
  for (const [position, exerciseId] of [BENCH, SQUAT, ROW].entries()) {
    await testDb.routineExercises.put({
      id: `item-${exerciseId}`,
      userId: USER_ID,
      routineId: "routine",
      exerciseId,
      position,
      targetRepsLow: 6,
      targetRepsHigh: 8,
      updatedAt: new Date(0),
      deletedAt: null,
    } as RoutineExerciseRow);
  }
});

afterEach(async () => {
  await testDb.delete();
});

const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);

function exercise(id: string, name: string, equipment: string): ExerciseRow {
  return { id, name, slug: id, equipment, trackingType: "weight_reps" } as ExerciseRow;
}

/**
 * These tests pin the double-progression rules: main lifts on a Size program
 * run them with the preset as is (issue #908's size profile).
 */
const SIZE_PROGRAM = {
  id: "program",
  isActive: true,
  dprGoal: "size",
  deletedAt: null,
} as ProgramRow;
const MAIN_TIERS = { dprTierOverrides: { bench: "main", squat: "main", row: "main" } } as const;

const EXERCISES = [
  exercise(BENCH, "Bench", "barbell"),
  exercise(SQUAT, "Squat", "barbell"),
  exercise(ROW, "Row", "cable"),
];

/** Logs a completed 3-set session straight into Dexie. */
async function logSession(
  exerciseId: string,
  daysBack: number,
  weight: number,
  reps: number,
  rpe: number | null,
) {
  const sessionId = uuidv7();
  const sessionExerciseId = uuidv7();
  const startedAt = daysAgo(daysBack);
  await testDb.sessions.put({
    id: sessionId,
    userId: USER_ID,
    routineId: null,
    name: null,
    startedAt,
    endedAt: new Date(startedAt.getTime() + 3_600_000),
    notes: null,
    bodyweight: null,
    intensity: null,
    deviceId: "d",
    updatedAt: startedAt,
    deletedAt: null,
    serverSeq: 0,
  });
  await testDb.sessionExercises.put({
    id: sessionExerciseId,
    userId: USER_ID,
    sessionId,
    exerciseId,
    position: 0,
    supersetGroup: null,
    notes: null,
    stickyNote: null,
    restSeconds: null,
    warmupSets: null,
    updatedAt: startedAt,
    deviceId: "d",
    deletedAt: null,
    serverSeq: 0,
  });
  for (let i = 0; i < 3; i++) {
    await testDb.sets.put({
      id: uuidv7(),
      userId: USER_ID,
      sessionExerciseId,
      setIndex: i,
      kind: "working",
      weight: String(weight),
      reps,
      durationSeconds: null,
      distance: null,
      rpe: rpe === null ? null : String(rpe),
      rir: null,
      restSeconds: null,
      restTargetSeconds: null,
      workSeconds: null,
      completedAt: startedAt,
      supersedesId: null,
      deletedAt: null,
      serverSeq: 0,
    } satisfies SetRow);
  }
}

const block: DprBlockRow = {
  id: "block",
  userId: USER_ID,
  startedAt: daysAgo(20),
  weeks: 8,
  endsAt: new Date(daysAgo(20).getTime() + 56 * DAY_MS),
  status: "active",
  aggressiveness: "moderate",
  experience: "intermediate",
  volumeMode: false,
  rolling: false,
  programId: null,
  createdAt: daysAgo(20),
  updatedAt: daysAgo(20),
  deviceId: "d",
  deletedAt: null,
  serverSeq: 0,
};

function lift(exerciseId: string, position: number, baseline: string | null): DprBlockLiftRow {
  return {
    id: `lift-${exerciseId}`,
    userId: USER_ID,
    blockId: block.id,
    exerciseId,
    position,
    baselineE1rm: baseline,
    goalE1rm: baseline === null ? null : String(Number(baseline) * 1.1),
    updatedAt: daysAgo(20),
    deviceId: "d",
    deletedAt: null,
    serverSeq: 0,
  };
}

async function context(enabled = true, running: DprBlockRow = block): Promise<DprContext | null> {
  const settings = { ...DEFAULT_SETTINGS, ...MAIN_TIERS, dprEnabled: enabled };
  return buildDprContext({
    settings,
    blocks: [running],
    lifts: [lift(BENCH, 0, "220"), lift(ROW, 1, null)],
    exercises: EXERCISES,
    snapshot: await loadDprSnapshot(testDb, { low: 6, high: 8 }),
    programs: [SIZE_PROGRAM],
    now: new Date(),
  });
}

function target(exerciseId: string, position: number): RoutineExerciseRow {
  return {
    exerciseId,
    position,
    targetRepsLow: 6,
    targetRepsHigh: 8,
    targetWeight: null,
    deletedAt: null,
  } as RoutineExerciseRow;
}

describe("in-session PRP (issue #212)", () => {
  it("prefills a focused lift's working sets with PRP's weight and the bottom of the range", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");

    const info = dprCallFor(ctx, BENCH, target(BENCH, 0));
    expect(info?.decision.call).toBe("increase");
    expect(dprWeightPlaceholder(info, "working")).toBe("190");
    // The box shows the lift's rep range; left blank it logs the top (issue #941).
    expect(dprRepsPlaceholder(info, "working")).toBe(
      `${info?.repRange.low}–${info?.repRange.high}`,
    );
    expect(dprRepsFallback(info, "working")).toBe(info?.repRange.high);
    expect(dprRepsFallback(info, "warmup")).toBeNull();
    // Warm-up sets keep the usual suggestion.
    expect(dprWeightPlaceholder(info, "warmup")).toBeNull();
  });

  it("gives no PRP call to a lift the routine gives a custom rule (issue #255)", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");

    const withRule = {
      ...target(BENCH, 0),
      progressionRule: { type: "linear" as const, increment: 5 },
    };
    expect(dprCallFor(ctx, BENCH, withRule)).toBeNull();
    expect(dprCallsForRoutine(ctx, [withRule])).toEqual([]);
  });

  it("ramps the working sets up to PRP's weight as the top set (issue #385)", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");

    const info = dprCallFor(ctx, BENCH, target(BENCH, 0));
    const weights = [0, 1, 2].map((ordinal) =>
      dprWeightPlaceholder(info, "working", { ordinal, count: 3 }),
    );
    expect(weights).toEqual(["170", "180", "190"]);
    // A set added past the plan stays at the top weight.
    expect(dprWeightPlaceholder(info, "working", { ordinal: 3, count: 3 })).toBe("190");
  });

  it("logs the PRP weight for a blank field, and the typed weight for an override", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    const info = ctx && dprCallFor(ctx, BENCH, target(BENCH, 0));
    const placeholder = Number(dprWeightPlaceholder(info ?? null, "working"));

    for (const [index, typed] of [
      [0, null],
      [1, 195],
    ] as const) {
      await completeSet(
        {
          userId: USER_ID,
          sessionExerciseId: "current",
          exerciseId: BENCH,
          setIndex: index,
          kind: "working",
          weight: typed ?? placeholder,
          reps: 6,
          rpe: 8,
        },
        testDb,
      );
    }
    const logged = (await testDb.sets.where("sessionExerciseId").equals("current").toArray())
      .sort((a, b) => a.setIndex - b.setIndex)
      .map((set) => set.weight);
    expect(logged).toEqual(["190", "195"]);
  });

  it("shows a badge and a why line for each call", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    const info = ctx && dprCallFor(ctx, BENCH, target(BENCH, 0));
    if (!info) throw new Error("expected a call");
    expect(dprBadge(info.decision.call)).toMatchObject({ word: "UP", symbol: "↑" });
    expect(dprWhyLine(info.decision, "lb")).toBe("PRP: hit 3×8 @ RPE 7 last time → +5 lb");

    expect(dprBadge("hold")).toMatchObject({ word: "STAY", symbol: "→" });
    expect(dprBadge("deload")).toMatchObject({ word: "DOWN", symbol: "↓" });
    expect(dprBadge("reenter")).toMatchObject({ word: "EASE", symbol: "↘" });
    expect(dprBadge("insufficient")).toMatchObject({ word: "RPE", symbol: "?" });
  });

  it("states today's target in one shape for every call (issue #712)", () => {
    const info = (
      call: DprCallInfo["decision"]["call"],
      targetReps: number | null,
    ): DprCallInfo => ({
      exerciseId: BENCH,
      decision: { call, weight: 185, previousWeight: 185, targetReps, reason: "", streak: 0 },
      repRange: { low: 8, high: 12 },
      increment: 5,
      rpeCap: 8,
      e1rm: null,
      e1rmBand: null,
      uncertain: true,
    });
    expect(dprTargetLine(info("hold", 11), "lb")).toBe("Target: 185 lb × 11 @ RPE 8");
    // Ramped working sets say how they build up to the target.
    expect(dprTargetLine(info("hold", 11), "lb", 4)).toBe(
      "Target: 185 lb × 11 @ RPE 8 · sets build 165 → 175 → 185",
    );
    expect(dprTargetLine(info("increase", 8), "kg", 1)).toBe("Target: 185 kg × 8 @ RPE 8");
    expect(dprTargetLine(info("light", 8), "lb", 3)).toBe("Target: 185 lb × 8");
    expect(dprTargetLine(info("insufficient", null), "lb")).toBe("Target: 185 lb");
    const noWeight = info("insufficient", null);
    expect(
      dprTargetLine({ ...noWeight, decision: { ...noWeight.decision, weight: null } }, "lb"),
    ).toBeNull();
  });

  it("gives every call a border color for its dashed outline (issue #712)", () => {
    for (const call of [
      "increase",
      "hold",
      "deload",
      "reenter",
      "light",
      "insufficient",
    ] as const) {
      expect(dprBadge(call).borderClassName).toMatch(/^border-\S+ dark:border-\S+$/);
    }
  });

  it("explains a layoff", async () => {
    await logSession(BENCH, 18, 200, 8, 7);
    const ctx = await context();
    const info = ctx && dprCallFor(ctx, BENCH, target(BENCH, 0));
    expect(info && dprWhyLine(info.decision, "lb")).toBe(
      "PRP: 18 days off — easing back in 5% → 190 lb",
    );
  });

  it("nudges for RPE on a focused lift's working sets only", () => {
    expect(needsRpeNudge(true, { kind: "working", rpe: null })).toBe(true);
    expect(needsRpeNudge(true, { kind: "working", rpe: "8.0" })).toBe(false);
    expect(needsRpeNudge(true, { kind: "warmup", rpe: null })).toBe(false);
    expect(needsRpeNudge(false, { kind: "working", rpe: null })).toBe(false);
  });

  it("leaves non-focused lifts alone", async () => {
    await logSession(SQUAT, 3, 315, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");
    const info = dprCallFor(ctx, SQUAT, target(SQUAT, 0));
    expect(info).toBeNull();
    expect(dprWeightPlaceholder(info, "working")).toBeNull();
    expect(dprRepsPlaceholder(info, "working")).toBeNull();
    expect(dprRepsFallback(info, "working")).toBeNull();
  });

  it("uses the equipment step: cable rows move in 5 lb steps", async () => {
    await logSession(ROW, 3, 120, 8, 7);
    const ctx = await context();
    const info = ctx && dprCallFor(ctx, ROW, target(ROW, 1));
    expect(info?.increment).toBe(5);
    expect(info?.decision.weight).toBe(125);
  });
});

describe("Routine PRP calls (issue #213)", () => {
  it("lists only focused lifts in the routine, in routine order", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    await logSession(ROW, 3, 120, 6, 9.5);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");
    const calls = dprCallsForRoutine(ctx, [target(ROW, 2), target(SQUAT, 1), target(BENCH, 0)]);
    expect(calls.map((c) => c.exerciseId)).toEqual([BENCH, ROW]);
    expect(calls.map((c) => [c.decision.call, c.decision.weight])).toEqual([
      ["increase", 190],
      ["hold", 120],
    ]);
  });

  it("hides everything when PRP is off or no block is running", async () => {
    expect(await context(false)).toBeNull();
    expect(
      buildDprContext({
        settings: { ...DEFAULT_SETTINGS, dprEnabled: true },
        blocks: [{ ...block, status: "completed" }],
        lifts: [],
        exercises: [],
        snapshot: await loadDprSnapshot(testDb, { low: 6, high: 8 }),
        now: new Date(),
      }),
    ).toBeNull();
  });

  it("folds a routine's calls into one badge summary (issue #284)", () => {
    const calls = (["hold", "increase", "increase", "light"] as const).map(
      (call) => ({ decision: { call } }) as DprCallInfo,
    );
    expect(dprCallCounts(calls)).toEqual([
      { call: "increase", count: 2 },
      { call: "hold", count: 1 },
      { call: "light", count: 1 },
    ]);
    expect(dprCallSummary(calls)).toBe("UP ↑2 STAY →1 LIGHT ↓1");
    expect(dprCallSummary([])).toBe("");
  });

  it("describes goal status for the chip popover", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");
    const line = dprGoalLine(ctx, BENCH);
    expect(line?.status).not.toBeNull();
    expect(line?.text).toMatch(/^(Ahead|On track|Behind) · e1RM \d+ → 242$/);
    expect(dprGoalLine(ctx, ROW)?.text).toBe("Goal unlocks after your next session with RPE");
    expect(dprGoalLine(ctx, SQUAT)).toBeNull();
  });

  it("shows a rolling phase's goal as a forecast to its next deload (issue #917)", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const phase = { ...block, rolling: true, weeks: 0, endsAt: ROLLING_PHASE_END };
    const ctx = await context(true, phase);
    if (!ctx) throw new Error("expected a PRP context");
    const lift = ctx.lifts.get(BENCH);
    if (!lift) throw new Error("expected the bench");
    const goal = dprLiftGoal(ctx, lift);
    expect(goal.forecast).toBe(true);
    expect(goal.goalDate?.toISOString().slice(0, 10)).toBe(ctx.deload.next);
    // Not the stored goal (242): a forecast from the estimate.
    expect(goal.goalE1rm).not.toBe(242);
    expect(dprGoalLine(ctx, BENCH)?.text).toMatch(
      new RegExp(`· e1RM \\d+ → ${Math.round(goal.goalE1rm ?? 0)}$`),
    );
  });
});

describe("pre-workout sheet (issue #235)", () => {
  it("formats a routine item's plan", () => {
    const plan = (sets: number | null, low: number | null, high: number | null) =>
      formatPlan({ targetSets: sets, targetRepsLow: low, targetRepsHigh: high });
    expect(plan(3, 6, 8)).toBe("3 × 6–8");
    expect(plan(3, 8, 8)).toBe("3 × 8");
    expect(plan(1, null, null)).toBe("1 set");
    expect(plan(null, 10, null)).toBe("10 reps");
    expect(plan(null, null, null)).toBeNull();
  });

  it("lists the routine in order with calls for the picked intensity", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");
    const items = [
      { ...target(SQUAT, 1), id: "b", targetSets: 3 },
      { ...target(BENCH, 0), id: "a", targetSets: 3 },
    ];

    const push = buildPreWorkoutRows(ctx, items, "push");
    expect(push.map((row) => row.name)).toEqual(["Bench", "Squat"]);
    expect(push[0]).toMatchObject({ plan: "3 × 6–8" });
    expect(push[0]?.dpr?.decision).toMatchObject({ call: "increase", weight: 190 });
    // Squat isn't a focused lift.
    expect(push[1]?.dpr).toBeNull();

    expect(buildPreWorkoutRows(ctx, items, "maintain")[0]?.dpr?.decision).toMatchObject({
      call: "hold",
      weight: 185,
    });
    // min(190, 185) × 0.9 = 166.5 → 165
    expect(buildPreWorkoutRows(ctx, items, "light")[0]?.dpr?.decision).toMatchObject({
      call: "light",
      weight: 165,
    });
  });

  it("lists a routine without PRP calls when PRP is off (issue #282)", () => {
    const items = [
      { ...target(SQUAT, 1), id: "b", targetSets: 3 },
      { ...target(BENCH, 0), id: "a", targetSets: 3 },
    ];
    const names = new Map(EXERCISES.map((exercise) => [exercise.id, exercise]));
    const rows = buildPreWorkoutRows(null, items, "maintain", names);
    expect(rows.map((row) => row.name)).toEqual(["Bench", "Squat"]);
    expect(rows[0]).toMatchObject({ plan: "3 × 6–8", dpr: null });
    expect(rows[1]?.dpr).toBeNull();
  });

  it("has a badge and why line for a light call", () => {
    expect(dprBadge("light").label).toBe("PRP: light day");
    expect(
      dprWhyLine(
        {
          call: "light",
          weight: 165,
          previousWeight: 185,
          targetReps: null,
          reason: "Light day — 165 instead of 185",
          streak: 0,
        },
        "lb",
      ),
    ).toBe("PRP: light day — 165 instead of 185");
  });
});

describe("mesocycle mode (issue #250)", () => {
  const chestBench = {
    ...exercise(BENCH, "Bench", "barbell"),
    primaryMuscles: ["chest"],
    secondaryMuscles: ["triceps"],
  } as ExerciseRow;
  const working = (count: number) =>
    Array.from({ length: count }, () => ({
      kind: "working" as const,
      weight: 100,
      reps: 8,
      rpe: 7,
    }));
  // A block started 8 days ago: 6 chest sets the week before, then 6 at an
  // easy RPE in week 1, so week 2 plans 8.
  const volumeBlock: DprBlockRow = { ...block, startedAt: daysAgo(8), volumeMode: true };
  const snapshot = {
    history: [daysAgo(12), daysAgo(6)].map((date) => ({
      exerciseId: BENCH,
      repRange: { low: 6, high: 8 },
      date,
      sets: working(6),
    })),
    routineRanges: [],
    usageRows: [],
    firstSessionAt: daysAgo(12),
    completedSessionCount: 2,
  };
  const build = (b: DprBlockRow) =>
    buildDprContext({
      settings: { ...DEFAULT_SETTINGS, dprEnabled: true },
      blocks: [b],
      lifts: [],
      exercises: [chestBench],
      snapshot,
      now: new Date(),
    });

  it("scales a routine's sets by the muscle's weekly plan", () => {
    const ctx = build(volumeBlock);
    expect(ctx?.volume?.get("chest")?.current).toMatchObject({ week: 2, planned: 8 });
    expect(dprVolumeSets(ctx, BENCH, { targetSets: 3 })).toBe(4);
    expect(dprVolumeLine(4, 3)).toBe("PRP volume: 4 sets this week (routine: 3)");
  });

  it("leaves set counts alone with the mode off or no routine count", () => {
    const off = build({ ...volumeBlock, volumeMode: false });
    expect(off?.volume).toBeNull();
    expect(dprVolumeSets(off, BENCH, { targetSets: 3 })).toBeNull();
    expect(dprVolumeSets(build(volumeBlock), BENCH, { targetSets: null })).toBeNull();
    expect(dprVolumeSets(null, BENCH, { targetSets: 3 })).toBeNull();
  });

  it("never gives a lift more than 4 working sets (issue #938)", () => {
    const off = build({ ...volumeBlock, volumeMode: false });
    expect(dprVolumeSets(off, BENCH, { targetSets: 5 })).toBe(4);
    expect(dprVolumeSets(off, BENCH, { targetSets: 4 })).toBeNull();
    expect(dprVolumeSets(build(volumeBlock), BENCH, { targetSets: 6 })).toBeLessThanOrEqual(4);
  });

  it("adds at most two sets to a whole workout (issue #964)", () => {
    const chest = (id: string) => ({ ...chestBench, id, slug: id, name: id }) as ExerciseRow;
    const ctx = buildDprContext({
      settings: { ...DEFAULT_SETTINGS, dprEnabled: true },
      blocks: [volumeBlock],
      lifts: [],
      exercises: [chestBench, chest("incline"), chest("fly"), chest("dip")],
      snapshot,
      now: new Date(),
    });
    // Each lift on its own would get 4 of the routine's 3.
    for (const id of [BENCH, "incline", "fly"]) {
      expect(dprVolumeSets(ctx, id, { targetSets: 3 })).toBe(4);
    }
    expect(
      dprWorkoutVolumeSets(ctx, [
        { exerciseId: BENCH, target: { targetSets: 3 } },
        { exerciseId: "incline", target: { targetSets: 3 } },
        { exerciseId: "fly", target: { targetSets: 3 } },
        // A routine over the cap is still cut to 4: cuts aren't budgeted.
        { exerciseId: "dip", target: { targetSets: 6 } },
      ]),
    ).toEqual([4, 4, null, 4]);
    expect(dprWorkoutVolumeSets(null, [{ exerciseId: BENCH, target: { targetSets: 3 } }])).toEqual([
      null,
    ]);
  });

  it("leaves an exercise with its own progression rule (issue #255) alone", () => {
    expect(
      dprVolumeSets(build(volumeBlock), BENCH, {
        targetSets: 3,
        progressionRule: { type: "linear", increment: 5 },
      } as RoutineExerciseRow),
    ).toBeNull();
  });
});

describe("deload weeks (issue #915)", () => {
  const deloadBlock: DprBlockRow = {
    ...block,
    startedAt: daysAgo(40),
    weeks: 4,
    status: "deload",
    endsAt: daysAgo(-5),
    volumeMode: false,
    rolling: false,
  };
  const build = (b: DprBlockRow) =>
    buildDprContext({
      settings: { ...DEFAULT_SETTINGS, dprEnabled: true },
      blocks: [b],
      lifts: [],
      exercises: EXERCISES,
      snapshot: {
        history: [],
        routineRanges: [],
        usageRows: [],
        firstSessionAt: null,
        completedSessionCount: 0,
      },
      now: new Date(),
    });

  it("cuts every routine's working sets about 40% in a deload week", () => {
    const ctx = build(deloadBlock);
    expect(ctx?.deload.current?.reason).toBe("block_end");
    expect(dprVolumeSets(ctx, BENCH, { targetSets: 3 })).toBe(2);
    // From the 4-set cap (issue #938): 5 sets deload from 4.
    expect(dprVolumeSets(ctx, ROW, { targetSets: 5 })).toBe(2);
    expect(dprVolumeSets(ctx, BENCH, { targetSets: 1 })).toBe(1);
  });

  it("leaves sets alone outside a deload week and on a lift with its own rule", () => {
    const active = build({ ...deloadBlock, status: "active", endsAt: daysAgo(-60), weeks: 12 });
    expect(active?.deload.current).toBeNull();
    expect(dprVolumeSets(active, BENCH, { targetSets: 3 })).toBeNull();
    expect(
      dprVolumeSets(build(deloadBlock), BENCH, {
        targetSets: 3,
        progressionRule: { type: "linear", increment: 5 },
      } as RoutineExerciseRow),
    ).toBeNull();
  });
});

describe("injuries and PRP (issue #627)", () => {
  const chest = {
    ...exercise(BENCH, "Bench", "barbell"),
    primaryMuscles: ["chest"],
    secondaryMuscles: ["triceps"],
  } as ExerciseRow;
  const dayKeyAgo = (n: number) => {
    const date = daysAgo(n);
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${m}-${d}`;
  };
  function injury(
    area: string,
    startedDaysAgo: number,
    healedDaysAgo: number | null,
    exerciseRules: InjuryExerciseRule[] = [],
  ) {
    return {
      id: `injury-${area}`,
      userId: USER_ID,
      area,
      side: "left",
      startedOn: dayKeyAgo(startedDaysAgo),
      healedOn: healedDaysAgo === null ? null : dayKeyAgo(healedDaysAgo),
      note: null,
      exerciseRules,
      createdAt: daysAgo(startedDaysAgo),
      updatedAt: daysAgo(startedDaysAgo),
      deviceId: "d",
      deletedAt: null,
      serverSeq: 0,
    };
  }
  async function injuredContext(
    injuries: ReturnType<typeof injury>[],
    settings: Partial<typeof DEFAULT_SETTINGS> = {},
  ) {
    const ctx = buildDprContext({
      settings: { ...DEFAULT_SETTINGS, ...MAIN_TIERS, dprEnabled: true, ...settings },
      blocks: [block],
      lifts: [lift(BENCH, 0, "220")],
      exercises: [chest],
      snapshot: await loadDprSnapshot(testDb, { low: 6, high: 8 }),
      programs: [SIZE_PROGRAM],
      injuries,
      now: new Date(),
    });
    if (!ctx) throw new Error("expected a PRP context");
    return ctx;
  }

  it("makes a lift a light day while an open injury hits its primary muscle", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await injuredContext([injury("chest", 1, null)]);
    expect(dprCallFor(ctx, BENCH, target(BENCH, 0))?.decision).toMatchObject({
      call: "light",
      weight: 165,
    });
    // A secondary hit only shows the hint.
    const elbow = await injuredContext([injury("elbow", 1, null)]);
    expect(dprCallFor(elbow, BENCH, target(BENCH, 0))?.decision.call).toBe("increase");
  });

  it("follows an exercise rule instead of the area: fine, or a weight cap", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const rule = (overrides: Partial<InjuryExerciseRule>): InjuryExerciseRule => ({
      exerciseId: BENCH,
      effect: "limit",
      maxWeight: null,
      units: null,
      repsLow: null,
      repsHigh: null,
      note: null,
      ...overrides,
    });
    const fine = await injuredContext([injury("chest", 1, null, [rule({ effect: "fine" })])]);
    expect(dprCallFor(fine, BENCH, target(BENCH, 0))?.decision.call).toBe("increase");
    // A wrist doesn't list the chest, but the rule ties bench to it.
    const capped = await injuredContext([
      injury("wrist", 1, null, [rule({ maxWeight: 175, units: "lb" })]),
    ]);
    expect(dprCallFor(capped, BENCH, target(BENCH, 0))?.decision).toMatchObject({
      call: "hold",
      weight: 175,
      reason: "Injury rule — capped at 175",
    });
  });

  it("keeps sessions logged while injured out of progression, then eases back in", async () => {
    await logSession(BENCH, 10, 185, 8, 7);
    // A grindy session while the chest was hurt would otherwise count as a miss.
    await logSession(BENCH, 4, 185, 4, 10);
    const ctx = await injuredContext([injury("chest", 5, 2)]);
    expect(dprCallFor(ctx, BENCH, target(BENCH, 0))?.decision).toMatchObject({
      call: "reenter",
      weight: 175,
      reason: "Back from injury — easing back in 5%",
    });
  });

  it("ignores injuries when they're set to tracking only (issue #731)", async () => {
    await logSession(BENCH, 10, 185, 8, 7);
    await logSession(BENCH, 4, 185, 8, 7);
    const off = { injuriesAffectPrp: false };
    const open = await injuredContext([injury("chest", 1, null)], off);
    expect(dprCallFor(open, BENCH, target(BENCH, 0))?.decision.call).toBe("increase");
    const healed = await injuredContext([injury("chest", 5, 2)], off);
    expect(dprCallFor(healed, BENCH, target(BENCH, 0))?.decision.call).toBe("increase");
  });
});

describe("progression profiles (issue #908)", () => {
  const RAISE = "raise";
  const profiled = async (settings: Partial<typeof DEFAULT_SETTINGS> = {}) => {
    const ctx = buildDprContext({
      settings: { ...DEFAULT_SETTINGS, dprEnabled: true, ...settings },
      blocks: [block],
      lifts: [lift(BENCH, 0, "220"), lift(RAISE, 1, null)],
      exercises: [
        {
          ...exercise(BENCH, "Barbell Bench Press", "barbell"),
          mechanic: "compound",
        } as ExerciseRow,
        {
          ...exercise(RAISE, "Dumbbell Lateral Raise", "dumbbell"),
          mechanic: "isolation",
        } as ExerciseRow,
      ],
      snapshot: await loadDprSnapshot(testDb, { low: 6, high: 10 }),
      now: new Date(),
    });
    if (!ctx) throw new Error("expected a PRP context");
    return ctx;
  };

  it("runs a main lift on a Both program as a top set and back-offs", async () => {
    await logSession(BENCH, 3, 185, 7, 7.5);
    const info = dprCallFor(await profiled(), BENCH, target(BENCH, 0));
    expect(info?.profile?.name).toBe("strength");
    // The routine's 6–8 wins; the top set aims at 7 and goes up one step.
    expect(info?.decision).toMatchObject({ call: "increase", targetReps: 7 });
    if (!info) throw new Error("expected a call");
    const top = 185 + info.increment;
    expect(info.decision.weight).toBe(top);
    expect(dprWeightPlaceholder(info, "working", { ordinal: 0, count: 3 })).toBe(String(top));
    const backoff = dprWeightPlaceholder(info, "working", { ordinal: 1, count: 3 });
    expect(Number(backoff)).toBeLessThan(top);
    expect(dprTargetLine(info, "lb", 3)).toBe(
      `Target: ${top} lb × 7 @ RPE 8 · back-offs ${backoff}`,
    );
  });

  it("keeps a lateral raise on reps over 10–20", async () => {
    await logSession(RAISE, 3, 20, 12, 7);
    const info = dprCallFor(await profiled(), RAISE, null);
    expect(info?.profile?.name).toBe("accessory");
    expect(info?.repRange).toEqual({ low: 10, high: 20 });
    expect(info?.rpeCap).toBe(9);
    expect(info?.decision).toMatchObject({ call: "hold", weight: 20, targetReps: 13 });
  });

  it("follows a tier override", async () => {
    await logSession(RAISE, 3, 20, 12, 7);
    const ctx = await profiled({ dprTierOverrides: { raise: "secondary" } });
    expect(dprCallFor(ctx, RAISE, null)?.profile?.name).toBe("secondary");
  });
});

describe("weekly rotation (issue #911)", () => {
  const rotated = async (dprRotation: (typeof DEFAULT_SETTINGS)["dprRotation"]) => {
    const ctx = buildDprContext({
      settings: { ...DEFAULT_SETTINGS, ...MAIN_TIERS, dprEnabled: true, dprRotation },
      blocks: [block],
      lifts: [lift(BENCH, 0, "220"), lift(ROW, 1, null)],
      exercises: EXERCISES,
      snapshot: await loadDprSnapshot(testDb, { low: 6, high: 8 }),
      programs: [SIZE_PROGRAM],
      now: new Date(),
    });
    if (!ctx?.rotation) throw new Error("expected a rotation");
    return ctx;
  };

  it("prefills a held lift at the same weight with a rep target inside the range", async () => {
    // Before this week whatever today is, so the lift is in the rotation.
    await logSession(BENCH, 8, 185, 8, 7);
    const pushed = await rotated({ pins: [BENCH] });
    expect(dprCallFor(pushed, BENCH, target(BENCH, 0))?.decision.call).toBe("increase");

    const week = pushed.rotation?.week ?? "";
    const ctx = await rotated({ skips: [{ exerciseId: BENCH, week }] });
    const info = dprCallFor(ctx, BENCH, target(BENCH, 0));
    expect(info).toMatchObject({ held: true, decision: { call: "hold", weight: 185 } });
    expect(info?.rpeCap).toBeLessThanOrEqual(8);
    expect(dprWeightPlaceholder(info, "working")).toBe("185");
    expect(dprRepsPlaceholder(info, "working")).toBe(
      `${info?.repRange.low}–${info?.repRange.high}`,
    );
    expect(dprBadge(info?.decision.call ?? "hold").word).toBe("STAY");
  });
});

describe("calibration sets (issue #912)", () => {
  it("asks for one on a lift PRP is unsure of, as the plan's top set", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");
    const info = dprCallFor(ctx, BENCH, target(BENCH, 0));
    expect(info?.uncertain).toBe(true);
    expect(info?.calibration).toMatchObject({ repsLow: 3, repsHigh: 5, rpe: 9, repOut: false });
    expect(dprCalibrationLine(info, "lb")).toMatch(/^Calibrate: \d+(\.\d+)? lb × 3–5 @ RPE 9$/);
    // A Size main lift ramps up to its top set, the last of three.
    expect(dprCalibrationOrdinal(info, 3)).toBe(2);
  });

  it("is quiet once PRP is sure of the lift", async () => {
    for (const back of [17, 14, 10, 7, 3]) await logSession(BENCH, back, 185, 8, 7);
    const ctx = await context();
    if (!ctx) throw new Error("expected a PRP context");
    const info = dprCallFor(ctx, BENCH, target(BENCH, 0));
    expect(info?.uncertain).toBe(false);
    expect(info?.calibration).toBeNull();
    expect(dprCalibrationLine(info, "lb")).toBeNull();
    expect(dprCalibrationOrdinal(info, 3)).toBeNull();
  });

  it("logs the flag on the set and can take it off again, append-only", async () => {
    const { set } = await completeSet(
      {
        userId: USER_ID,
        sessionExerciseId: "current",
        exerciseId: BENCH,
        setIndex: 0,
        kind: "working",
        weight: 205,
        reps: 4,
        rpe: 9,
        calibration: true,
      },
      testDb,
    );
    expect(set.calibration).toBe(true);
    const unmarked = await updateSetCalibration(set, false, testDb);
    expect(unmarked).toMatchObject({ calibration: false, supersedesId: set.id });
  });
});

describe("plateau rungs (issue #914)", () => {
  const today = () => dayKey(new Date());
  async function plateauContext(dprPlateau: unknown): Promise<DprContext> {
    const ctx = buildDprContext({
      settings: { ...DEFAULT_SETTINGS, ...MAIN_TIERS, dprEnabled: true, dprPlateau } as never,
      blocks: [block],
      lifts: [lift(BENCH, 0, "220"), lift(ROW, 1, null)],
      exercises: [...EXERCISES, exercise("cgbp", "Close-Grip Bench", "barbell")],
      snapshot: await loadDprSnapshot(testDb, { low: 6, high: 8 }),
      programs: [SIZE_PROGRAM],
      now: new Date(),
    });
    if (!ctx) throw new Error("expected a PRP context");
    return ctx;
  }
  const step = (rung: string, extra: Record<string, unknown>) => ({
    steps: [{ exerciseId: BENCH, rung, startedOn: today(), weeks: 4, ...extra }],
  });

  it("gives a running variant the call, seeded below its lift's", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ctx = await plateauContext(step("variant", { variantId: "cgbp" }));
    const variant = dprCallFor(ctx, "cgbp", target(BENCH, 0));
    expect(variant?.decision.weight).toBeGreaterThan(100);
    expect(variant?.decision.weight).toBeLessThan(190);
    // An unfocused lift with no rung still gets no call.
    expect(dprCallFor(ctx, SQUAT, target(SQUAT, 1))).toBeNull();
  });

  it("runs a range rung's range, and a volume rung adds a set", async () => {
    await logSession(BENCH, 3, 185, 8, 7);
    const ranged = await plateauContext(step("range", { range: { low: 3, high: 5 } }));
    expect(dprCallFor(ranged, BENCH, target(BENCH, 0))?.repRange).toEqual({ low: 3, high: 5 });
    const volume = await plateauContext(step("volume", { extraSets: 1 }));
    expect(dprVolumeSets(volume, BENCH, { targetSets: 3 })).toBe(4);
    expect(dprVolumeSets(volume, ROW, { targetSets: 3 })).toBeNull();
    // Never past 4 working sets (issue #938).
    const two = await plateauContext(step("volume", { extraSets: 2 }));
    expect(dprVolumeSets(two, BENCH, { targetSets: 3 })).toBe(4);
    expect(dprVolumeSets(volume, BENCH, { targetSets: 4 })).toBe(4);
  });
});

describe("formatRepRange (issue #941)", () => {
  it("shows a range with an en dash, and one number when both ends meet", () => {
    expect(formatRepRange(8, 12)).toBe("8–12");
    expect(formatRepRange(5, 5)).toBe("5");
  });
});
