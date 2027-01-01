import {
  type DprSourceRows,
  applyDprProfiles,
  buildDprSnapshot,
  buildProfileContext,
  callForLift,
  liftDecisionLog,
  liftProgress,
} from "@jim/core";
import { describe, expect, it } from "vitest";
import { type DprStatusInput, dprStatusFromRows } from "../dpr-status.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date("2026-09-26T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY_MS);

function rows(): DprSourceRows {
  const sessions: DprSourceRows["sessions"][number][] = [];
  const sessionExercises: DprSourceRows["sessionExercises"][number][] = [];
  const sets: DprSourceRows["sets"][number][] = [];
  const log = (
    id: string,
    exerciseId: string,
    back: number,
    weight: number,
    reps: number,
    rpe: number | null,
    routineId: string | null,
  ) => {
    sessions.push({
      id,
      routineId,
      startedAt: daysAgo(back),
      endedAt: daysAgo(back),
      deletedAt: null,
    });
    sessionExercises.push({ id: `${id}-se`, sessionId: id, exerciseId, deletedAt: null });
    for (let i = 0; i < 3; i++) {
      sets.push({
        id: `${id}-${i}`,
        sessionExerciseId: `${id}-se`,
        setIndex: i,
        kind: "working",
        weight: String(weight),
        reps,
        rpe: rpe === null ? null : String(rpe),
        supersedesId: null,
        deletedAt: null,
      });
    }
  };
  log("s1", "bench", 30, 185, 8, 8, "push");
  log("s2", "bench", 23, 190, 8, 7.5, "push");
  log("s3", "bench", 16, 195, 7, 8, "push");
  log("s4", "bench", 9, 195, 8, 8, "push");
  log("s5", "bench", 2, 200, 6, 9.5, "push");
  log("s6", "squat", 5, 275, 5, null, null);
  // A deleted workout never counts.
  log("s7", "bench", 1, 400, 10, 6, "push");
  sessions[sessions.length - 1] = {
    ...(sessions.at(-1) as DprSourceRows["sessions"][number]),
    deletedAt: now,
  };

  return {
    sessions,
    sessionExercises,
    sets,
    routines: [{ id: "push", updatedAt: daysAgo(60), deletedAt: null }],
    routineExercises: [
      {
        routineId: "push",
        exerciseId: "bench",
        targetRepsLow: 6,
        targetRepsHigh: 8,
        updatedAt: daysAgo(60),
        deletedAt: null,
      },
    ],
  };
}

const input: DprStatusInput = {
  user: {
    units: "lb",
    dprEnabled: true,
    dprAggressiveness: "moderate",
    dprExperience: "intermediate",
    dprEquipmentIncrements: {},
    dprDefaultRepLow: 6,
    dprDefaultRepHigh: 10,
  },
  blocks: [
    {
      id: "old",
      startedAt: daysAgo(120),
      weeks: 8,
      endsAt: daysAgo(64),
      status: "completed",
      aggressiveness: "moderate",
      experience: "novice",
      deletedAt: null,
    },
    {
      id: "block",
      startedAt: daysAgo(21),
      weeks: 8,
      endsAt: new Date(daysAgo(21).getTime() + 56 * DAY_MS),
      status: "active",
      aggressiveness: "moderate",
      experience: "intermediate",
      deletedAt: null,
    },
  ],
  lifts: [
    {
      blockId: "block",
      exerciseId: "squat",
      position: 1,
      baselineE1rm: null,
      goalE1rm: null,
      deletedAt: null,
    },
    {
      blockId: "block",
      exerciseId: "bench",
      position: 0,
      baselineE1rm: "240.00",
      goalE1rm: "260.00",
      deletedAt: null,
    },
    {
      blockId: "old",
      exerciseId: "row",
      position: 0,
      baselineE1rm: "150.00",
      goalE1rm: "160.00",
      deletedAt: null,
    },
  ],
  exercises: [
    { id: "bench", name: "Bench Press", equipment: "barbell" },
    { id: "squat", name: "Squat", equipment: "barbell" },
  ],
  rows: rows(),
  now,
};

describe("dpr_status", () => {
  const status = dprStatusFromRows(input);

  it("reports the settings and the running block", () => {
    expect(status).toMatchObject({ enabled: true, preset: "moderate", experience: "intermediate" });
    expect(status.block).toMatchObject({ weeks: 8, status: "active", ended: false });
    expect(status.lifts.map((l) => l.exercise.name)).toEqual(["Bench Press", "Squat"]);
  });

  it("reports this week's rotation, read-only (#910)", () => {
    expect(status.rotation).toMatchObject({
      rotating: true,
      cadenceWeeks: 1,
      pushedCount: 1,
      automatic: true,
    });
    const rotationOf = (s: typeof status, id: string) =>
      s.lifts.find((l) => l.exercise.id === id)?.rotation;
    expect(rotationOf(status, "bench")).toMatchObject({ pushed: true, reason: "rotation" });
    // Squat's first weighted session was this week: it joins the rotation next week.
    expect(rotationOf(status, "squat")).toMatchObject({ pushed: false, reason: "no_weight" });

    const skipped = dprStatusFromRows({
      ...input,
      user: {
        ...input.user,
        weekStart: 0,
        dprRotation: { skips: [{ exerciseId: "bench", week: "2026-09-20" }] },
      },
    });
    expect(rotationOf(skipped, "bench")).toMatchObject({ pushed: false, reason: "skipped" });
    // A held lift STAYs at its weight with a rep target inside the range (#911).
    const heldBench = skipped.lifts.find((l) => l.exercise.id === "bench")?.nextCall;
    expect(heldBench).toMatchObject({ call: "hold", held: true, weight: 200 });
    expect(heldBench?.targetRpe).toBeLessThanOrEqual(8);
    expect(heldBench?.targetReps).toBeGreaterThanOrEqual(6);
    expect(heldBench?.targetReps).toBeLessThanOrEqual(8);

    const disliked = dprStatusFromRows({
      ...input,
      exercises: input.exercises.map((e) => ({ ...e, slug: e.id })),
      preferences: [
        { exerciseSlug: "bench", preference: "dislike", updatedAt: now, deletedAt: null },
      ],
    });
    expect(disliked.lifts.find((l) => l.exercise.id === "bench")?.rotation?.reason).toBe(
      "disliked",
    );
  });

  it("reports the tempo each lift's history is keyed on (#916)", () => {
    const bench = status.lifts.find((l) => l.exercise.id === "bench");
    expect(bench?.nextCall.tempo).toBeNull();
    expect(bench?.recentDecisions.every((d) => d.tempo === null)).toBe(true);

    const tempoed = dprStatusFromRows({
      ...input,
      rows: {
        ...input.rows,
        routineExercises: input.rows.routineExercises.map((item) => ({
          ...item,
          tempo: "3-1-1",
          updatedAt: now,
        })),
      },
    });
    const next = tempoed.lifts.find((l) => l.exercise.id === "bench")?.nextCall;
    expect(next?.tempo).toBe("3-1-1");
    // A tempo with no history yet starts fresh instead of reusing the streak.
    expect(next?.call).toBe("insufficient");
  });

  it("matches the core functions the web app uses", () => {
    const snapshot = applyDprProfiles(
      buildDprSnapshot(input.rows, { low: 6, high: 10 }),
      buildProfileContext({ exercises: input.exercises, goal: "both" }),
    );
    const settings = {
      units: "lb" as const,
      aggressiveness: "moderate" as const,
      increments: {},
      defaultRange: { low: 6, high: 10 },
    };
    const block = input.blocks[1];
    if (!block) throw new Error("fixture");
    const call = callForLift({
      snapshot,
      exerciseId: "bench",
      equipment: "barbell",
      settings,
      block,
      now,
    });
    const progress = liftProgress(
      snapshot,
      "bench",
      block,
      { baselineE1rm: 240, goalE1rm: 260 },
      now,
    );
    const log = liftDecisionLog({
      snapshot,
      exerciseId: "bench",
      equipment: "barbell",
      settings,
      now,
    });

    const bench = status.lifts[0];
    expect(bench?.nextCall).toEqual({
      call: call.decision.call,
      weight: call.decision.weight,
      targetReps: call.decision.targetReps,
      targetRpe: call.rpeCap,
      held: false,
      deloadWeek: false,
      reason: call.decision.reason,
      weightStep: expect.objectContaining({ step: 2.5, source: "default" }),
      repRange: call.repRange,
      tempo: call.tempo,
      profile: call.profile && {
        name: call.profile.name,
        mode: call.profile.mode,
        defaultRepRange: call.profile.repRange,
        backoffPct: call.profile.backoffPct,
      },
      e1rm: call.e1rm === null ? null : Math.round(call.e1rm * 100) / 100,
      e1rmBand: call.e1rmBand,
      uncertain: call.uncertain,
      calibration: call.calibration,
    });
    expect(bench?.e1rm.current).toBeCloseTo(progress.currentE1rm ?? 0, 2);
    expect(bench?.status).toBe(progress.status);
    expect(bench?.recentDecisions).toHaveLength(5);
    expect(bench?.recentDecisions.map((d) => d.call)).toEqual(
      log.slice(0, 5).map((e) => e.decision.call),
    );
  });

  it("makes the expected calls from the fixture history", () => {
    const [bench, squat] = status.lifts;
    // Last bench session: 200×6 @ 9.5 — reps in range, not a miss (issue #726): add a rep.
    expect(bench?.nextCall).toMatchObject({
      call: "hold",
      weight: 200,
      targetReps: 7,
      repRange: { low: 6, high: 8 },
    });
    expect(bench?.repRanges).toEqual([{ low: 6, high: 8 }]);
    // PRP's personal e1RM estimate (issue #909): five sessions with RPE, a sure band.
    expect(bench?.nextCall.e1rm).toBeGreaterThan(235);
    expect(bench?.nextCall.e1rm).toBeLessThan(260);
    expect(bench?.nextCall.e1rmBand?.low).toBeLessThan(bench?.nextCall.e1rm ?? 0);
    expect(bench?.nextCall.e1rmBand?.high).toBeGreaterThan(bench?.nextCall.e1rm ?? 0);
    expect(bench?.nextCall.uncertain).toBe(false);
    // One squat session, no RPE: a guess with a wide band.
    expect(squat?.nextCall.uncertain).toBe(true);
    expect(bench?.e1rm).toMatchObject({ baseline: 240, goal: 260 });
    // Squat has no RPE yet.
    expect(squat?.nextCall).toMatchObject({ call: "insufficient", reason: "Add RPE for PRP" });
    // Sure of bench, so no calibration set; squat's call waits on RPE first (issue #912).
    expect(bench?.nextCall.calibration).toBeNull();
    expect(squat?.nextCall.calibration).toBeNull();
    expect(squat?.e1rm).toEqual({
      baseline: null,
      current: null,
      goal: null,
      goalIsForecast: false,
    });
    expect(squat?.status).toBeNull();
  });

  it("asks for a calibration set on a lift it is unsure of (#912)", () => {
    const base = rows();
    const withOhp: DprStatusInput = {
      ...input,
      exercises: [
        ...input.exercises,
        {
          id: "ohp",
          name: "Overhead Press",
          equipment: "barbell",
          mechanic: "compound" as const,
        },
      ],
      lifts: [
        ...input.lifts,
        {
          blockId: "block",
          exerciseId: "ohp",
          position: 2,
          baselineE1rm: null,
          goalE1rm: null,
          deletedAt: null,
        },
      ],
      rows: {
        ...base,
        sessions: [
          ...base.sessions,
          {
            id: "o1",
            routineId: null,
            startedAt: daysAgo(3),
            endedAt: daysAgo(3),
            deletedAt: null,
          },
        ],
        sessionExercises: [
          ...base.sessionExercises,
          { id: "o1-se", sessionId: "o1", exerciseId: "ohp", deletedAt: null },
        ],
        sets: [
          ...base.sets,
          {
            id: "o1-0",
            sessionExerciseId: "o1-se",
            setIndex: 0,
            kind: "working",
            weight: "115",
            reps: 5,
            rpe: "8",
            supersedesId: null,
            deletedAt: null,
          },
        ],
      },
    };
    const ohp = dprStatusFromRows(withOhp).lifts.find((lift) => lift.exercise.id === "ohp");
    expect(ohp?.nextCall.uncertain).toBe(true);
    expect(ohp?.nextCall.calibration).toMatchObject({
      repsLow: 3,
      repsHigh: 5,
      rpe: 9,
      repOut: false,
      reason: "uncertain",
    });
    expect(ohp?.nextCall.calibration?.weight).toBeGreaterThan(0);
  });

  it("reports no block when none is running", () => {
    const none = dprStatusFromRows({
      ...input,
      blocks: [input.blocks[0] as DprStatusInput["blocks"][number]],
    });
    expect(none.block).toBeNull();
    expect(none.lifts).toEqual([]);
  });
});

describe("dpr_status stall and fatigue (issue #913)", () => {
  /** Bench three sets a week, oldest first: [days ago, weight, reps, rpe]. */
  const benchRows = (entries: [number, number, number, number][]): DprSourceRows => {
    const base = rows();
    const kept = base.sessionExercises.filter((se) => se.exerciseId !== "bench");
    const keptIds = new Set(kept.map((se) => se.sessionId));
    const out = {
      ...base,
      sessions: base.sessions.filter((session) => keptIds.has(session.id)),
      sessionExercises: kept,
      sets: base.sets.filter((set) => kept.some((se) => se.id === set.sessionExerciseId)),
    };
    entries.forEach(([back, weight, reps, rpe], n) => {
      const id = `b${n}`;
      out.sessions.push({
        id,
        routineId: "push",
        startedAt: daysAgo(back),
        endedAt: daysAgo(back),
        deletedAt: null,
      });
      out.sessionExercises.push({
        id: `${id}-se`,
        sessionId: id,
        exerciseId: "bench",
        deletedAt: null,
      });
      for (let i = 0; i < 3; i++) {
        out.sets.push({
          id: `${id}-${i}`,
          sessionExerciseId: `${id}-se`,
          setIndex: i,
          kind: "working",
          weight: String(weight),
          reps,
          rpe: String(rpe),
          supersedesId: null,
          deletedAt: null,
        });
      }
    });
    return out;
  };
  const benchOf = (status: ReturnType<typeof dprStatusFromRows>) =>
    status.lifts.find((lift) => lift.exercise.id === "bench");

  it("reports a progressing lift as neither stalled nor fatigued", () => {
    const status = dprStatusFromRows(input);
    expect(benchOf(status)?.stall).toMatchObject({ stalled: false, fatigued: false, reason: null });
    expect(status.fatigue).toEqual({
      fatigue: false,
      reason: null,
      fatiguedLifts: 0,
      stalledLifts: 0,
    });
  });

  it("reports a flat lift as stalled against the expected rate", () => {
    const flat = benchRows(
      [37, 30, 23, 16, 9, 2].map((back) => [back, 195, 8, 8] as [number, number, number, number]),
    );
    const bench = benchOf(dprStatusFromRows({ ...input, rows: flat }))?.stall;
    expect(bench).toMatchObject({ stalled: true, fatigued: false, reason: "flat" });
    expect(bench?.weeklyRate?.expected).toBeGreaterThan(0);
  });

  it("suggests the plateau ladder's next rung for a stalled lift (#914)", () => {
    const flat = benchRows(
      [37, 30, 23, 16, 9, 2].map((back) => [back, 195, 8, 8] as [number, number, number, number]),
    );
    const plateauInput = {
      ...input,
      rows: flat,
      exercises: input.exercises.map((exercise) =>
        exercise.id === "bench"
          ? { ...exercise, mechanic: "compound" as const, primaryMuscles: ["chest"] }
          : exercise,
      ),
      catalog: [
        {
          id: "cgbp",
          name: "Close-Grip Bench Press",
          equipment: "barbell",
          mechanic: "compound" as const,
          primaryMuscles: ["chest", "triceps"],
        },
      ],
    };
    const first = benchOf(dprStatusFromRows(plateauInput))?.plateau;
    expect(first).toMatchObject({ active: null, returning: false, hold: null });
    expect(first?.suggestion?.rung).toBe("range");
    // Not now on the range rung: two weeks later the variant comes up.
    const snoozedOn = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const later = benchOf(
      dprStatusFromRows({
        ...plateauInput,
        user: {
          ...input.user,
          dprPlateau: { snoozes: [{ exerciseId: "bench", rung: "range", on: snoozedOn }] },
        },
      }),
    )?.plateau;
    expect(later?.suggestion).toMatchObject({
      rung: "variant",
      variant: { id: "cgbp", name: "Close-Grip Bench Press" },
    });
  });

  it("reports RPE up at the same load as fatigue", () => {
    const tiring = benchRows([
      [16, 195, 8, 7],
      [9, 195, 8, 7.5],
      [2, 195, 8, 8.5],
    ]);
    const status = dprStatusFromRows({ ...input, rows: tiring });
    expect(benchOf(status)?.stall).toMatchObject({
      fatigued: true,
      stalled: false,
      reason: "rpe_drift",
      repsLost: 1.5,
    });
    // One lift alone doesn't make the lifter fatigued.
    expect(status.fatigue).toMatchObject({ fatigue: false, fatiguedLifts: 1 });
  });
});

describe("dpr_status deload weeks (issue #915)", () => {
  it("reports the next scheduled deload while none is running", () => {
    const { deload } = dprStatusFromRows(input);
    expect(deload).toMatchObject({
      active: false,
      week: null,
      reason: null,
      everyWeeks: 5,
      setsKept: 0.6,
      past: [],
    });
    expect(deload?.next).toMatch(/^2026-/);
  });

  it("keeps the load and holds every lift in a scheduled deload week", () => {
    // Bench weekly from 37 days ago, a block from 40 days ago: five trained weeks.
    const base = rows();
    const kept = base.sessionExercises.filter((se) => se.exerciseId !== "bench");
    const keptIds = new Set(kept.map((se) => se.sessionId));
    const sessions = base.sessions.filter((session) => keptIds.has(session.id));
    const sessionExercises = [...kept];
    const sets = base.sets.filter((set) => kept.some((se) => se.id === set.sessionExerciseId));
    [37, 30, 23, 16, 9, 2].forEach((back, n) => {
      const id = `w${n}`;
      sessions.push({
        id,
        routineId: "push",
        startedAt: daysAgo(back),
        endedAt: daysAgo(back),
        deletedAt: null,
      });
      sessionExercises.push({
        id: `${id}-se`,
        sessionId: id,
        exerciseId: "bench",
        deletedAt: null,
      });
      for (let i = 0; i < 3; i++) {
        sets.push({
          id: `${id}-${i}`,
          sessionExerciseId: `${id}-se`,
          setIndex: i,
          kind: "working",
          weight: String(185 + n * 5),
          reps: 8,
          rpe: "7",
          supersedesId: null,
          deletedAt: null,
        });
      }
    });
    const weekly: DprSourceRows = { ...base, sessions, sessionExercises, sets };
    const status = dprStatusFromRows({
      ...input,
      blocks: [
        {
          ...(input.blocks[1] as DprStatusInput["blocks"][number]),
          startedAt: daysAgo(40),
          weeks: 12,
          endsAt: new Date(daysAgo(40).getTime() + 84 * DAY_MS),
        },
      ],
      rows: weekly,
    });
    expect(status.deload).toMatchObject({
      active: true,
      week: "2026-09-20",
      reason: "scheduled",
      weeksSince: 0,
    });
    const bench = status.lifts.find((lift) => lift.exercise.id === "bench");
    expect(bench?.nextCall).toMatchObject({
      call: "hold",
      deloadWeek: true,
      weight: 210,
      targetRpe: 7,
    });
    expect(bench?.rotation).toMatchObject({ pushed: false, reason: "deload" });
  });
});

describe("dpr_status with injuries (issue #731)", () => {
  const injured: DprStatusInput = {
    ...input,
    exercises: [
      { id: "bench", name: "Bench Press", equipment: "barbell", primaryMuscles: ["chest"] },
      { id: "squat", name: "Squat", equipment: "barbell" },
    ],
    injuries: [
      {
        id: "chest",
        area: "chest",
        side: "left",
        startedOn: "2026-09-25",
        healedOn: null,
        deletedAt: null,
      },
    ],
  };
  const benchCall = (status: ReturnType<typeof dprStatusFromRows>) =>
    status.lifts.find((lift) => lift.exercise.name === "Bench Press")?.nextCall?.call;

  it("makes an injured lift a light day", () => {
    expect(benchCall(dprStatusFromRows(injured))).toBe("light");
  });

  it("ignores injuries when they're set to tracking only", () => {
    const tracking = dprStatusFromRows({
      ...injured,
      user: { ...injured.user, injuriesAffectPrp: false },
    });
    expect(benchCall(tracking)).toBe(benchCall(dprStatusFromRows(input)));
    expect(benchCall(tracking)).not.toBe("light");
  });
});

describe("dpr_status goal and tiers (issue #907)", () => {
  const withTiers: DprStatusInput = {
    ...input,
    user: { ...input.user, dprTierOverrides: { squat: "accessory" } },
    exercises: [
      { id: "bench", name: "Bench Press", equipment: "barbell", mechanic: "compound" },
      { id: "squat", name: "Barbell Squat", equipment: "barbell", mechanic: "compound" },
    ],
  };
  const program = (over: Partial<NonNullable<DprStatusInput["programs"]>[number]>) => ({
    id: "p",
    name: "PPL",
    isActive: true,
    deletedAt: null,
    ...over,
  });

  it("shows each lift's tier, the inferred one and any override", () => {
    const [bench, squat] = dprStatusFromRows(withTiers).lifts;
    expect(bench?.tier).toEqual({ tier: "main", inferred: "main", override: null });
    expect(squat?.tier).toEqual({ tier: "accessory", inferred: "main", override: "accessory" });
  });

  it("defaults the goal to both with no program", () => {
    expect(dprStatusFromRows(withTiers).goal).toEqual({ goal: "both", program: null });
  });

  it("reads the goal from the active program", () => {
    const status = dprStatusFromRows({
      ...withTiers,
      programs: [
        program({ id: "old", name: "Old", isActive: false, dprGoal: "size" }),
        program({ dprGoal: "strength" }),
      ],
    });
    expect(status.goal).toEqual({ goal: "strength", program: { id: "p", name: "PPL" } });
  });
  it("makes each call on the lift's tier × goal profile (issue #908)", () => {
    const [bench, squat] = dprStatusFromRows(withTiers).lifts;
    // Main × Both runs the strength profile: the top set judged alone, back-offs 10% lighter.
    expect(bench?.nextCall.profile).toEqual({
      name: "strength",
      mode: "load",
      defaultRepRange: { low: 3, high: 6 },
      backoffPct: 0.1,
    });
    // The routine's 6–8 still wins over the profile's 3–6.
    expect(bench?.nextCall.repRange).toEqual({ low: 6, high: 8 });
    // No routine sets the squat's range, so it runs the accessory override's 10–20.
    expect(squat?.nextCall.profile?.name).toBe("accessory");
    expect(squat?.nextCall.repRange).toEqual({ low: 10, high: 20 });
    expect(squat?.nextCall.targetRpe).toBe(9);

    const size = dprStatusFromRows({ ...withTiers, programs: [program({ dprGoal: "size" })] });
    expect(size.lifts[0]?.nextCall.profile?.name).toBe("size");
  });
});
