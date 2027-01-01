import { describe, expect, it } from "vitest";
import { applyInjuryLimit } from "../../injuries/effects";
import { decideProgression } from "../../progression/rules";
import { warmupRamp } from "../../sessions/exercise-extras";
import type { DprHistoryEntry } from "../decide";
import { roundToIncrement } from "../equipment-increments";
import { type DprUserSettings, callForLift } from "../lift-status";
import {
  NO_GYM_KEY,
  learnMachineStep,
  liftLoadStep,
  lowestOnStep,
  parseMachineSteps,
  repointMachineSteps,
  stackWeights,
  withMachineStep,
} from "../machine-steps";
import { workingSetWeights } from "../ramp";
import type { DprSnapshot } from "../snapshot";

const day = (n: number) => new Date(Date.UTC(2026, 10, n, 18));

function entry(n: number, weight: number, gymId: string | null = null): DprHistoryEntry {
  return {
    exerciseId: "pulldown",
    date: day(n),
    repRange: { low: 8, high: 12 },
    gymId,
    sets: [1, 2, 3].map(() => ({ kind: "working" as const, weight, reps: 12, rpe: 8 })),
  };
}

const settings: DprUserSettings = {
  units: "lb",
  aggressiveness: "moderate",
  increments: {},
  defaultRange: { low: 8, high: 12 },
};

const snapshot = (history: DprHistoryEntry[]): DprSnapshot => ({
  history,
  routineRanges: [],
  usageRows: [],
  firstSessionAt: null,
  completedSessionCount: history.length,
});

const call = (
  history: DprHistoryEntry[],
  extra: Partial<DprUserSettings> = {},
  gymId?: string | null,
  equipment = "cable",
) =>
  callForLift({
    snapshot: snapshot(history),
    exerciseId: "pulldown",
    equipment,
    settings: { ...settings, ...extra },
    gymId,
    now: day(25),
  });

const missedSession = (weight: number) => ({
  ...entry(22, weight),
  sets: entry(22, weight).sets.map((set) => ({ ...set, reps: 9 })),
});

const STACK = [entry(1, 92.5), entry(8, 100), entry(15, 107.5), entry(22, 115)];

describe("learnMachineStep", () => {
  it.each([
    ["a 7.5 lb stack", [92.5, 100, 107.5, 115], { start: 2.5, step: 7.5 }],
    ["a 10 lb stack off 5", [45, 55, 65], { start: 5, step: 10 }],
    ["a skipped pin", [40, 60, 70, 80], { start: 10, step: 10 }],
    ["repeats and order", [100, 115, 107.5, 100], { start: 2.5, step: 7.5 }],
  ])("reads %s", (_, weights, expected) => {
    expect(learnMachineStep(weights, "lb")).toEqual(expected);
  });

  it.each([
    ["too few weights", [100, 107.5, 107.5]],
    ["a step seen once", [100, 107.5, 122.5]],
    ["one typo", [100, 107.5, 115, 116]],
    ["no weights", [0]],
  ])("waits on %s", (_, weights) => {
    expect(learnMachineStep(weights, "lb")).toBeNull();
  });

  it("reads kg stacks", () => {
    expect(learnMachineStep([20, 22.5, 25], "kg")).toEqual({ start: 2.5, step: 2.5 });
  });
});

describe("rounding to a machine's pins", () => {
  const pins = { start: 10, step: 7.5 };
  it("lands on pins and never goes under the lightest", () => {
    expect(roundToIncrement(120, pins)).toBe(122.5);
    expect(roundToIncrement(121, pins, "down")).toBe(115);
    expect(roundToIncrement(116, pins, "up")).toBe(122.5);
    expect(roundToIncrement(4, pins, "down")).toBe(10);
  });

  it("finds the lowest pin on a step", () => {
    expect(lowestOnStep(115, 7.5)).toBe(2.5);
    expect(lowestOnStep(100, 10)).toBe(10);
  });
});

describe("PRP on a learned stack", () => {
  it("asks for 122.5, not 120, and ramps on the pins", () => {
    const info = call(STACK);
    expect(info.decision).toMatchObject({ call: "increase", weight: 122.5, previousWeight: 115 });
    expect(info.incrementSource).toBe("learned");
    expect(workingSetWeights(info.decision, 3, info.increment)).toEqual([107.5, 115, 122.5]);
  });

  it("keeps two gyms apart and follows the one picked", () => {
    const history = [...STACK.map((e) => ({ ...e, gymId: "a" })), entry(23, 60, "b")];
    expect(call(history, {}, "a").incrementSource).toBe("learned");
    expect(call(history, {}, "b").increment).toBe(5);
    // Left out, it's where the lift was last done.
    expect(call(history).gymId).toBe("b");
  });

  it("puts a correction first, then the user's own equipment step", () => {
    const machineSteps = withMachineStep({}, "pulldown", null, { start: 5, step: 10, units: "lb" });
    expect(call(STACK, { machineSteps }).increment).toEqual({ start: 5, step: 10 });
    expect(call(STACK, { increments: { cable: { lb: 2.5 } } }).incrementSource).toBe("equipment");
    // A correction in the other unit doesn't apply.
    expect(call(STACK, { machineSteps, units: "kg" }).incrementSource).not.toBe("corrected");
  });

  it("leaves bars and dumbbells on their usual step", () => {
    expect(call(STACK, {}, null, "dumbbell").increment).toBe(5);
  });
});

describe("warm-ups and repeated weights", () => {
  const warmups = (weights: number[]) =>
    weights.map((weight) => ({ kind: "warmup" as const, weight, reps: 5, rpe: null }));

  it("learns past warm-ups that sit between pins", () => {
    const history = STACK.map((e) => ({ ...e, sets: [...warmups([45, 65, 90]), ...e.sets] }));
    expect(call(history).incrementSource).toBe("learned");
    expect(call(history).decision.weight).toBe(122.5);
  });

  it("ramps warm-ups on the pins", () => {
    const ramp = warmupRamp(115, 45, { start: 2.5, step: 7.5 });
    expect(ramp.map((set) => set.weight)).toEqual([40, 62.5, 85]);
  });

  const missed = (n: number, weight: number, gymId: string | null) => ({
    ...entry(n, weight, gymId),
    sets: entry(n, weight).sets.map((set) => ({ ...set, reps: 9 })),
  });

  it("moves a STAY from another gym to a pin here, lighter on a tie", () => {
    const history = [...[90, 100, 110].map((w, i) => entry(i + 1, w, "b")), missed(22, 115, "a")];
    const here = call(history, {}, "b");
    expect(here.decision).toMatchObject({ call: "hold", weight: 110, previousWeight: 115 });
    expect(call(history, {}, "a").decision.weight).toBe(115);
  });

  it("moves a STAY after a correction, and on a deload week", () => {
    const machineSteps = withMachineStep({}, "pulldown", null, { start: 9, step: 9, units: "lb" });
    const history = [missed(22, 115, null)];
    expect(call(history, { machineSteps }).decision).toMatchObject({ call: "hold", weight: 117 });
    const deload = callForLift({
      snapshot: snapshot(history),
      exerciseId: "pulldown",
      equipment: "cable",
      settings: { ...settings, machineSteps },
      deloadWeek: true,
      now: day(25),
    });
    expect(deload.decision.weight).toBe(117);
  });
});

describe("rules and injury caps on pins", () => {
  it("moves a small rule jump to the next pin", () => {
    const decision = decideProgression({
      rule: { type: "double", increment: 2.5, deload: null },
      sessions: [entry(22, 115)],
      target: { targetSets: 3, targetRepsLow: 8, targetRepsHigh: 12 },
      loadStep: { start: 10, step: 7.5 },
    } as never);
    expect(decision.weight).toBe(122.5);
  });

  it("holds a rule's weight on a pin", () => {
    const decision = decideProgression({
      rule: { type: "double", increment: 5, deload: null },
      sessions: [missedSession(115)],
      target: { targetSets: 3, targetRepsLow: 8, targetRepsHigh: 12 },
      loadStep: { start: 10, step: 10 },
    } as never);
    expect(decision).toMatchObject({ call: "hold", weight: 110, previousWeight: 115 });
  });

  it("never lifts a cap up to the lightest pin", () => {
    const { decision } = call(STACK);
    const limit = { maxWeight: 8, reps: null };
    expect(applyInjuryLimit(decision, limit, { start: 10, step: 7.5 }).weight).toBe(8);
  });
});

describe("stored corrections", () => {
  it("sets, clears and drops bad entries", () => {
    const pins = { start: 10, step: 7.5, units: "lb" as const };
    const set = withMachineStep(null, "a", null, pins);
    expect(set).toEqual({ a: { [NO_GYM_KEY]: pins } });
    expect(withMachineStep(set, "a", null, null)).toEqual({});
    expect(parseMachineSteps({ a: { g: { ...pins, step: 0 } }, b: 3 })).toEqual({});
  });
});

describe("repointMachineSteps", () => {
  const at = (step: number) => ({ start: step, step, units: "lb" as const });
  it("moves a merged lift's steps, keeping the kept lift's own", () => {
    const steps = { old: { g1: at(5), g2: at(10) }, kept: { g1: at(7.5) } };
    expect(repointMachineSteps(steps, "old", "kept")).toEqual({
      kept: { g1: at(7.5), g2: at(10) },
    });
    expect(repointMachineSteps(steps, "other", "kept")).toBeNull();
  });
});

describe("stackWeights", () => {
  it("shows what was used and three pins past it", () => {
    const { loadStep } = liftLoadStep({
      history: STACK,
      exerciseId: "pulldown",
      equipment: "cable",
      units: "lb",
    });
    const stack = stackWeights(loadStep, [92.5, 107.5, 115]);
    expect(stack.map((w) => w.weight)).toEqual([92.5, 100, 107.5, 115, 122.5, 130, 137.5]);
    expect(stack.filter((w) => w.used).map((w) => w.weight)).toEqual([92.5, 107.5, 115]);
    expect(stackWeights(5, [])).toEqual([]);
  });
});
