import { describe, expect, it } from "vitest";
import {
  type TierExercise,
  isDprGoal,
  liftTier,
  parseTierOverrides,
  programDprGoal,
  resolveLiftTier,
} from "../tier";

const compound = (
  name: string,
  equipment: string | null,
  primaryMuscles: string[] = ["quadriceps"],
): TierExercise => ({
  name,
  equipment,
  mechanic: "compound",
  category: "strength",
  primaryMuscles,
  secondaryMuscles: ["glutes"],
});
const isolation = (name: string, equipment: string | null, muscle: string): TierExercise => ({
  name,
  equipment,
  mechanic: "isolation",
  category: "strength",
  primaryMuscles: [muscle],
  secondaryMuscles: [],
});

describe("liftTier", () => {
  it.each([
    ["Barbell Squat", "barbell"],
    ["Barbell Full Squat", "barbell"],
    ["Front Squat (Clean Grip)", "barbell"],
    ["Barbell Bench Press - Medium Grip", "barbell"],
    ["Barbell Incline Bench Press - Medium Grip", "barbell"],
    ["Close-Grip Bench Press", "barbell"],
    ["Barbell Deadlift", "barbell"],
    ["Sumo Deadlift", "barbell"],
    ["Trap Bar Deadlift", "other"],
    ["Standing Military Press", "barbell"],
    ["Barbell Shoulder Press", "barbell"],
    ["Push Press", "barbell"],
  ])("%s is main", (name, equipment) => {
    expect(liftTier(compound(name, equipment))).toBe("main");
  });

  it.each([
    ["Dumbbell Bench Press", "dumbbell"],
    ["Dumbbell Shoulder Press", "dumbbell"],
    ["Smith Machine Squat", "machine"],
    ["Leg Press", "machine"],
    ["Hack Squat", "machine"],
    ["Bent Over Barbell Row", "barbell"],
    ["Romanian Deadlift", "barbell"],
    ["Stiff-Legged Barbell Deadlift", "barbell"],
    ["Barbell Lunge", "barbell"],
    ["Bulgarian Split Squat", "dumbbell"],
    ["Goblet Squat", "dumbbell"],
    ["Barbell Hip Thrust", "barbell"],
    ["Wide-Grip Lat Pulldown", "cable"],
    ["Pullups", "body only"],
    ["Dips - Chest Version", "body only"],
  ])("%s is secondary", (name, equipment) => {
    expect(liftTier(compound(name, equipment))).toBe("secondary");
  });

  it.each([
    ["Barbell Curl", "barbell", "biceps"],
    ["Dumbbell Lateral Raise", "dumbbell", "shoulders"],
    ["Triceps Pushdown", "cable", "triceps"],
    ["Leg Extensions", "machine", "quadriceps"],
    ["Standing Calf Raises", "machine", "calves"],
    ["Cable Crossover", "cable", "chest"],
  ])("%s is accessory", (name, equipment, muscle) => {
    expect(liftTier(isolation(name, equipment, muscle))).toBe("accessory");
  });

  it("reads a custom exercise with no mechanic from its muscles", () => {
    const base = { name: "Landmine Press", equipment: "barbell", category: "strength" as const };
    expect(
      liftTier({ ...base, primaryMuscles: ["chest"], secondaryMuscles: ["triceps", "shoulders"] }),
    ).toBe("secondary");
    expect(liftTier({ name: "Cable Fly", primaryMuscles: ["chest"], secondaryMuscles: [] })).toBe(
      "accessory",
    );
  });

  it("calls anything that isn't strength work an accessory", () => {
    expect(liftTier({ ...compound("Barbell Squat", "barbell"), category: "cardio" })).toBe(
      "accessory",
    );
  });
});

describe("tier overrides", () => {
  const squat = { id: "a", ...compound("Barbell Squat", "barbell") };

  it("uses the override when one is set, else the inferred tier", () => {
    expect(resolveLiftTier(squat, { a: "accessory" })).toBe("accessory");
    expect(resolveLiftTier(squat, { b: "accessory" })).toBe("main");
    expect(resolveLiftTier(squat, null)).toBe("main");
  });

  it("drops stored values that aren't tiers", () => {
    expect(parseTierOverrides({ a: "main", b: "huge", c: 3 })).toEqual({ a: "main" });
    expect(parseTierOverrides(null)).toEqual({});
    expect(parseTierOverrides(["main"])).toEqual({});
  });
});

describe("program goal", () => {
  it("defaults to both", () => {
    expect(programDprGoal(null)).toBe("both");
    expect(programDprGoal({})).toBe("both");
    expect(programDprGoal({ dprGoal: "nonsense" })).toBe("both");
    expect(programDprGoal({ dprGoal: "strength" })).toBe("strength");
  });

  it("knows the goals", () => {
    expect(["strength", "size", "both"].every(isDprGoal)).toBe(true);
    expect(isDprGoal("power")).toBe(false);
  });
});
