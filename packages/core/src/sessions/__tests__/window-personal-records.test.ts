import { describe, expect, it } from "vitest";
import { estimateOneRepMax } from "../../one-rep-max";
import {
  detectWindowPr,
  windowPersonalRecords,
  windowPrsFromRows,
} from "../window-personal-records";

const LOADED = { repsAtWeight: false };
const BODYWEIGHT = { repsAtWeight: true };
const NOW = new Date("2027-01-02T12:00:00Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

function set(weight: number | null, reps: number, days: number, id = `s${days}-${weight}`) {
  return { id, weight, reps, completedAt: daysAgo(days) };
}

describe("detectWindowPr", () => {
  const allTime = set(205, 5, 140);

  it("gives the longest window the set beats", () => {
    const history = [allTime, set(185, 5, 80)];
    const pr = detectWindowPr(set(195, 5, 0), history, LOADED);
    expect(pr).toMatchObject({ days: 90, kind: "1rm" });
    expect(pr?.value).toBeCloseTo(estimateOneRepMax(195, 5));
    expect(pr?.allTimeBest).toBeCloseTo(estimateOneRepMax(205, 5));
    expect(pr?.allTimeBestAt).toEqual(allTime.completedAt);
  });

  it("falls back to a shorter window when a better set sits inside the longer one", () => {
    const history = [allTime, set(200, 5, 75), set(190, 5, 45)];
    expect(detectWindowPr(set(195, 5, 0), history, LOADED)?.days).toBe(60);
    const closer = [allTime, set(200, 5, 75), set(198, 5, 50)];
    expect(detectWindowPr(set(195, 5, 0), closer, LOADED)?.days).toBe(30);
  });

  it("is null for an all-time PR", () => {
    expect(detectWindowPr(set(210, 5, 0), [allTime], LOADED)).toBeNull();
  });

  it("is null when a set in the last 30 days was as good", () => {
    const history = [allTime, set(195, 5, 10)];
    expect(detectWindowPr(set(195, 5, 0), history, LOADED)).toBeNull();
  });

  it("needs history older than the window", () => {
    // Everything within 20 days: no window is covered yet.
    const history = [set(205, 5, 20), set(185, 5, 10)];
    expect(detectWindowPr(set(195, 5, 0), history, LOADED)).toBeNull();
    // A set 40 days back covers 30 days only.
    expect(detectWindowPr(set(195, 5, 0), [set(205, 5, 40)], LOADED)?.days).toBe(30);
  });

  it("ignores sets completed after it", () => {
    const history = [allTime, set(200, 5, -1)];
    expect(detectWindowPr(set(195, 5, 0), history, LOADED)?.days).toBe(90);
  });

  it("counts reps for a bodyweight movement, apart from loaded sets", () => {
    const history = [set(null, 20, 120), set(null, 12, 50), set(25, 10, 50)];
    expect(detectWindowPr(set(null, 15, 0), history, BODYWEIGHT)).toMatchObject({
      days: 90,
      kind: "reps_at_weight",
      value: 15,
      allTimeBest: 20,
    });
    expect(detectWindowPr(set(null, 15, 0), history, LOADED)).toBeNull();
  });

  it("is null without reps", () => {
    expect(detectWindowPr(set(100, 0, 0), [allTime], LOADED)).toBeNull();
  });
});

describe("windowPersonalRecords", () => {
  it("marks each set against the sets before it", () => {
    const sets = [set(205, 5, 140, "a"), set(185, 5, 1, "b"), set(195, 5, 0, "c")];
    const prs = windowPersonalRecords(sets, LOADED);
    expect([...prs.keys()]).toEqual(["b", "c"]);
    expect(prs.get("b")?.days).toBe(90);
    expect(prs.get("c")?.days).toBe(90);
  });
});

describe("windowPrsFromRows", () => {
  const sessions = [{ id: "w", deletedAt: null }];
  const sessionExercises = [{ id: "se", sessionId: "w", exerciseId: "dip", deletedAt: null }];
  const row = (id: string, weight: number, reps: number, days: number) => ({
    id,
    supersedesId: null,
    sessionExerciseId: "se",
    kind: "working",
    weight: String(weight),
    reps,
    completedAt: daysAgo(days),
    deletedAt: null,
  });
  const sets = [row("old", 90, 8, 140), row("mid", 45, 8, 20), row("new", 60, 12, 0)];
  const exercises = [
    { id: "dip", category: "strength" as const, trackingType: "weighted_bodyweight" },
  ];

  it("finds window PRs across the rows", () => {
    expect([...windowPrsFromRows({ sessions, sessionExercises, sets, exercises }).keys()]).toEqual([
      "mid",
      "new",
    ]);
  });

  it("leaves out a set that holds a visible all-time PR", () => {
    const personalRecords = [
      { setId: "new", kind: "reps_at_weight" as const, exerciseId: "dip", deletedAt: null },
    ];
    const prs = windowPrsFromRows({ sessions, sessionExercises, sets, exercises, personalRecords });
    expect([...prs.keys()]).toEqual(["mid"]);
  });

  it("still marks a set whose only PR is a hidden kind", () => {
    const personalRecords = [
      { setId: "new", kind: "volume" as const, exerciseId: "dip", deletedAt: null },
    ];
    const prs = windowPrsFromRows({ sessions, sessionExercises, sets, exercises, personalRecords });
    expect(prs.has("new")).toBe(true);
  });
});
