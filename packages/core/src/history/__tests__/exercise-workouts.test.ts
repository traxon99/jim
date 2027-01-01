import { describe, expect, it } from "vitest";
import { estimateOneRepMax } from "../../one-rep-max";
import { groupExerciseWorkouts, oneRepMaxGain, setRunsLine } from "../exercise-workouts";

const at = (day: number, minute = 0) => new Date(Date.UTC(2026, 11, day, 18, minute));

describe("groupExerciseWorkouts", () => {
  const sets = [
    { id: "c", sessionId: "s2", completedAt: at(29, 5), weight: 187.5, reps: 7 },
    { id: "a", sessionId: "s1", completedAt: at(25), weight: 185, reps: 8 },
    { id: "b", sessionId: "s2", completedAt: at(29), weight: 187.5, reps: 8 },
    { id: "d", sessionId: "s3", completedAt: at(30), weight: 100, reps: 5 },
  ];

  it("groups by workout, newest first, sets in the order done", () => {
    const workouts = groupExerciseWorkouts(sets);
    expect(workouts.map((w) => w.sessionId)).toEqual(["s3", "s2", "s1"]);
    expect(workouts[1]?.sets.map((s) => s.id)).toEqual(["b", "c"]);
    expect(workouts[1]?.date).toEqual(at(29));
  });

  it("takes each workout's best e1RM and its volume", () => {
    const [, s2] = groupExerciseWorkouts(sets);
    expect(s2?.oneRepMax).toBe(estimateOneRepMax(187.5, 8));
    expect(s2?.volume).toBe(187.5 * 8 + 187.5 * 7);
  });

  it("leaves warm-up sets out of the volume", () => {
    const [only] = groupExerciseWorkouts([
      { sessionId: "s", completedAt: at(1), weight: 95, reps: 5, kind: "warmup" },
      { sessionId: "s", completedAt: at(1, 3), weight: 185, reps: 5, kind: "working" },
    ]);
    expect(only?.volume).toBe(185 * 5);
  });

  it("gives a workout with no weighted set no e1RM", () => {
    const [only] = groupExerciseWorkouts([
      { sessionId: "s", completedAt: at(1), weight: null, reps: 12 },
    ]);
    expect(only?.oneRepMax).toBeNull();
  });
});

describe("setRunsLine", () => {
  it("says the weight once per run", () => {
    expect(
      setRunsLine([
        { weight: 187.5, reps: 8 },
        { weight: 187.5, reps: 8 },
        { weight: 187.5, reps: 7 },
      ]),
    ).toBe("187.5 × 8, 8, 7");
    expect(
      setRunsLine([
        { weight: 185, reps: 8 },
        { weight: 190, reps: 6 },
        { weight: 190, reps: 5 },
      ]),
    ).toBe("185 × 8 · 190 × 6, 5");
  });

  it("is null without a weighted set", () => {
    expect(setRunsLine([{ weight: null, reps: 10 }])).toBeNull();
  });
});

describe("oneRepMaxGain", () => {
  const point = (day: number, value: number) => ({
    date: new Date(Date.UTC(2026, 10, day)),
    estimatedOneRepMax: value,
  });

  it("compares the latest point with the earliest in the window", () => {
    expect(oneRepMaxGain([point(1, 200), point(20, 220), point(28, 230)], 14)).toBe(10);
    expect(oneRepMaxGain([point(1, 200), point(20, 220), point(28, 230)])).toBe(30);
  });

  it("is null without an earlier point in the window", () => {
    expect(oneRepMaxGain([point(1, 200)])).toBeNull();
    expect(oneRepMaxGain([point(1, 200), point(28, 230)], 14)).toBeNull();
  });
});
