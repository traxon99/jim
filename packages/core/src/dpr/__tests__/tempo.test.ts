import { describe, expect, it } from "vitest";
import { backtestHistory } from "../backtest";
import { type DprHistoryEntry, type DprSet, sessionsForKey } from "../decide";
import { callForLift, liftDecisionLog } from "../lift-status";
import { DPR_PRESETS } from "../presets";
import { type DprSnapshot, buildDprSnapshot } from "../snapshot";
import {
  currentTempo,
  suggestedTempo,
  suggestedTempoChanges,
  tempoKey,
  tempoPenalty,
  tempoSeedWeight,
} from "../tempo";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const range = { low: 6, high: 10 };
const working = (weight: number, reps: number, rpe = 8): DprSet => ({
  kind: "working",
  weight,
  reps,
  rpe,
});
const entry = (
  n: number,
  weight: number,
  reps: number,
  tempo?: string | null,
  rpe = 8,
): DprHistoryEntry => ({
  exerciseId: "curl",
  repRange: range,
  date: day(n),
  sets: [working(weight, reps, rpe), working(weight, reps, rpe), working(weight, reps, rpe)],
  ...(tempo === undefined ? {} : { tempo }),
});
const settings = {
  units: "lb" as const,
  aggressiveness: "moderate" as const,
  increments: {},
  defaultRange: range,
};
const snapshot = (history: DprHistoryEntry[], extra: Partial<DprSnapshot> = {}): DprSnapshot => ({
  history,
  routineRanges: [],
  usageRows: [],
  firstSessionAt: null,
  completedSessionCount: history.length,
  ...extra,
});
const call = (history: DprHistoryEntry[], tempo?: string | null, now = day(15)) =>
  callForLift({
    snapshot: snapshot(history),
    exerciseId: "curl",
    equipment: "dumbbell",
    settings,
    tempo,
    now,
  });

describe("tempoKey", () => {
  it("reads the canonical form and treats nothing or junk as no tempo", () => {
    expect(tempoKey("311")).toBe("3-1-1");
    expect(tempoKey("3-1-1-0")).toBe("3-1-1");
    expect(tempoKey("2-0-x")).toBe("2-0-X");
    expect(tempoKey(null)).toBeNull();
    expect(tempoKey(undefined)).toBeNull();
    expect(tempoKey("")).toBeNull();
    expect(tempoKey("fast")).toBeNull();
  });
});

describe("history keyed on tempo", () => {
  const history = [entry(0, 20, 10, null), entry(7, 20, 10), entry(14, 25, 8, "3-1-1")];

  it("a null tempo matches sessions logged before tempo existed", () => {
    expect(sessionsForKey(history, "curl", range, null)).toHaveLength(2);
    expect(sessionsForKey(history, "curl", range)).toHaveLength(2);
    expect(sessionsForKey(history, "curl", range, "3-1-1")).toHaveLength(1);
    expect(sessionsForKey(history, "curl", range, "311")).toHaveLength(1);
    expect(sessionsForKey(history, "curl", range, "4-0-1")).toHaveLength(0);
  });

  it("keeps a lift with no tempo history on its streak", () => {
    const old = [entry(0, 20, 10), entry(7, 20, 10), entry(14, 20, 10)];
    const withoutTempoField = call(old, undefined);
    const explicitNone = call(old, null);
    expect(withoutTempoField.decision.call).toBe("increase");
    expect(withoutTempoField.decision).toEqual(explicitNone.decision);
    expect(withoutTempoField.tempo).toBeNull();
    // Same result as before tempo existed: the history is the same three sessions.
    expect(withoutTempoField.decision.streak).toBeGreaterThanOrEqual(2);
  });

  it("splits the decision log by tempo and tags each entry", () => {
    const log = liftDecisionLog({
      snapshot: snapshot(history),
      exerciseId: "curl",
      equipment: "dumbbell",
      settings,
      now: day(15),
    });
    expect(new Set(log.map((row) => row.tempo))).toEqual(new Set([null, "3-1-1"]));
  });

  it("the backtest replays each tempo on its own history", () => {
    const rows = backtestHistory(history, {
      preset: DPR_PRESETS.moderate,
      incrementFor: () => 5,
    });
    // The 3-1-1 session has no earlier session at its tempo, so nothing to suggest from.
    expect(rows.map((row) => row.date.getTime())).not.toContain(day(14).getTime());
  });
});

describe("a tempo change starts a fresh comparison", () => {
  const old = [entry(0, 40, 10), entry(7, 40, 10), entry(14, 40, 10)];

  it("ignores the old tempo's streak and seeds the weight from its e1RM", () => {
    const same = call(old, null);
    const changed = call(old, "3-1-1");
    expect(same.decision.call).toBe("increase");
    expect(changed.tempo).toBe("3-1-1");
    expect(changed.decision.call).toBe("insufficient");
    expect(changed.decision.weight).not.toBeNull();
    // Slower reps: seeded under what the old tempo's top set was.
    expect(changed.decision.weight as number).toBeLessThanOrEqual(40);
    expect(changed.decision.weight as number).toBeGreaterThan(20);
  });

  it("seeds less for a slower tempo and not at all lower for a faster one", () => {
    const base = {
      history: old,
      exerciseId: "curl",
      repRange: range,
      repsToFailure: 8,
      increment: 5,
    };
    const slow = tempoSeedWeight({ ...base, tempo: "4-1-1" }) as number;
    const mild = tempoSeedWeight({ ...base, tempo: "3-0-1" }) as number;
    const fast = tempoSeedWeight({ ...base, tempo: "1-0-X" }) as number;
    expect(slow).toBeLessThanOrEqual(mild);
    expect(mild).toBeLessThanOrEqual(fast);
  });

  it("has nothing to seed from without history at another tempo", () => {
    expect(
      tempoSeedWeight({
        history: [],
        exerciseId: "curl",
        repRange: range,
        tempo: "3-1-1",
        repsToFailure: 8,
        increment: 5,
      }),
    ).toBeNull();
  });

  it("once the new tempo has a session it decides on its own history", () => {
    const next = [...old, entry(21, 30, 10, "3-1-1")];
    const result = call(next, "3-1-1", day(22));
    expect(result.decision.call).not.toBe("insufficient");
    expect(result.decision.previousWeight).toBe(30);
  });
});

describe("tempoPenalty", () => {
  it("charges slower tempos a little and faster ones nothing", () => {
    expect(tempoPenalty(null, "3-1-1")).toBeCloseTo(0.06);
    expect(tempoPenalty("3-1-1", null)).toBe(0);
    expect(tempoPenalty("2-0-1", "2-0-1")).toBe(0);
    expect(tempoPenalty(null, "10-5-X")).toBe(0.1);
  });
});

describe("current tempo", () => {
  it("is the most recently updated routine lift's, else the last session's", () => {
    const history = [entry(0, 20, 10, "3-1-1"), entry(7, 20, 10, "2-0-1")];
    expect(currentTempo(snapshot(history), "curl")).toBe("2-0-1");
    expect(
      currentTempo(
        snapshot(history, {
          routineTempos: [
            { exerciseId: "curl", tempo: "4-0-1", updatedAt: day(1) },
            { exerciseId: "curl", tempo: null, updatedAt: day(5) },
          ],
        }),
        "curl",
      ),
    ).toBeNull();
    expect(currentTempo(snapshot([entry(0, 20, 10)]), "curl")).toBeNull();
  });
});

describe("the snapshot reads the session exercise's tempo", () => {
  it("tags each history entry, and old rows without a tempo read as none", () => {
    const base = {
      routineId: null,
      startedAt: day(0),
      endedAt: day(0),
      deletedAt: null,
    };
    const set = (id: string, sessionExerciseId: string) => ({
      id,
      sessionExerciseId,
      setIndex: 0,
      kind: "working" as const,
      weight: 20,
      reps: 10,
      rpe: 8,
      supersedesId: null,
      deletedAt: null,
    });
    const built = buildDprSnapshot(
      {
        sessions: [
          { id: "a", ...base },
          { id: "b", ...base, startedAt: day(7), endedAt: day(7) },
        ],
        sessionExercises: [
          { id: "a1", sessionId: "a", exerciseId: "curl", deletedAt: null },
          { id: "b1", sessionId: "b", exerciseId: "curl", tempo: "311", deletedAt: null },
        ],
        sets: [set("s1", "a1"), set("s2", "b1")],
        routines: [],
        routineExercises: [],
      },
      range,
    );
    expect(built.history.map((h) => h.tempo)).toEqual([null, "3-1-1"]);
  });
});

describe("suggested tempos", () => {
  const ex = (
    name: string,
    over: Partial<{ equipment: string; mechanic: "compound" | "isolation" }> = {},
  ) => ({ id: name, name, equipment: "dumbbell", mechanic: "isolation" as const, ...over });

  it("gives isolation 3-1-1 and machine compounds, rows and pulldowns 2-0-1", () => {
    expect(suggestedTempo({ exercise: ex("Lateral Raise") })).toBe("3-1-1");
    expect(suggestedTempo({ exercise: ex("Leg Extension", { equipment: "machine" }) })).toBe(
      "3-1-1",
    );
    expect(
      suggestedTempo({
        exercise: ex("Leg Press", { equipment: "machine", mechanic: "compound" }),
      }),
    ).toBe("2-0-1");
    expect(
      suggestedTempo({
        exercise: ex("Lat Pulldown", { equipment: "cable", mechanic: "compound" }),
      }),
    ).toBe("2-0-1");
    expect(
      suggestedTempo({
        exercise: ex("Dumbbell Row", { equipment: "dumbbell", mechanic: "compound" }),
      }),
    ).toBe("2-0-1");
  });

  it("gives main lifts and other free-weight compounds none", () => {
    const barbell = { equipment: "barbell", mechanic: "compound" as const };
    expect(suggestedTempo({ exercise: ex("Barbell Squat", barbell) })).toBeNull();
    expect(suggestedTempo({ exercise: ex("Barbell Bench Press", barbell) })).toBeNull();
    expect(
      suggestedTempo({
        exercise: ex("Dumbbell Lunge", { equipment: "dumbbell", mechanic: "compound" }),
      }),
    ).toBeNull();
  });

  it("never gives deadlifts, Olympic lifts or singles one, whatever the tier", () => {
    const barbell = { equipment: "barbell", mechanic: "compound" as const };
    for (const name of [
      "Barbell Deadlift",
      "Romanian Deadlift",
      "Power Clean",
      "Barbell Snatch",
      "Push Jerk",
    ]) {
      expect(
        suggestedTempo({ exercise: ex(name, barbell), overrides: { [name]: "accessory" } }),
      ).toBeNull();
    }
    expect(suggestedTempo({ exercise: ex("Bicep Curl"), targetRepsHigh: 1 })).toBeNull();
    expect(suggestedTempo({ exercise: ex("Bicep Curl"), targetRepsHigh: 8 })).toBe("3-1-1");
  });

  it("follows a tier override", () => {
    expect(
      suggestedTempo({
        exercise: ex("Leg Press", { equipment: "machine", mechanic: "compound" }),
        overrides: { "Leg Press": "accessory" },
      }),
    ).toBe("3-1-1");
  });

  it("changes only lifts with no tempo", () => {
    const changes = suggestedTempoChanges([
      { key: "a", current: null, exercise: ex("Bicep Curl") },
      { key: "b", current: "4-0-1", exercise: ex("Lateral Raise") },
      { key: "c", current: "junk", exercise: ex("Triceps Pushdown") },
      {
        key: "d",
        current: undefined,
        exercise: ex("Barbell Deadlift", { equipment: "barbell", mechanic: "compound" }),
      },
    ]);
    expect(changes).toEqual([
      { key: "a", tempo: "3-1-1" },
      { key: "c", tempo: "3-1-1" },
    ]);
  });
});
