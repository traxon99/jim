import { describe, expect, it } from "vitest";
import { resolveCurrentRows } from "../../sync/supersede";
import {
  type EditableSessionExerciseRow,
  type EditableSessionRow,
  type EditableSetRow,
  type WorkoutDraft,
  draftFromWorkout,
  planPainEdit,
  planWorkoutEdit,
  recomputePersonalRecords,
  undoDraftFor,
  workoutDraftProblem,
} from "../edit-workout";

const T0 = new Date("2026-11-25T18:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const NOW = new Date("2026-11-28T12:00:00Z");

function session(over: Partial<EditableSessionRow> = {}): EditableSessionRow {
  return {
    id: "s1",
    userId: "u1",
    name: "Legs",
    notes: null,
    startedAt: T0,
    endedAt: at(50),
    routineId: "r1",
    gymId: "g1",
    intensity: null,
    bodyweight: "182.4",
    deletedAt: null,
    ...over,
  };
}

function item(id: string, exerciseId: string, position: number): EditableSessionExerciseRow {
  return {
    id,
    userId: "u1",
    sessionId: "s1",
    exerciseId,
    position,
    supersetGroup: null,
    notes: null,
    restSeconds: null,
    tempo: null,
    deletedAt: null,
  };
}

function set(
  id: string,
  sessionExerciseId: string,
  setIndex: number,
  weight: number,
  reps: number,
  minute: number,
): EditableSetRow {
  return {
    id,
    userId: "u1",
    sessionExerciseId,
    setIndex,
    kind: "working",
    weight: String(weight),
    reps,
    durationSeconds: null,
    distance: null,
    rpe: null,
    rir: null,
    restSeconds: 90,
    restTargetSeconds: 90,
    workSeconds: null,
    completedAt: at(minute),
    supersedesId: null,
    deletedAt: null,
    serverSeq: 3,
  };
}

const items = [item("se1", "squat", 0), item("se2", "rdl", 1)];
const sets = [
  set("a1", "se1", 0, 225, 5, 5),
  set("a2", "se1", 1, 225, 5, 8),
  set("a3", "se1", 2, 225, 5, 11),
  set("b1", "se2", 0, 185, 8, 20),
];

let counter = 0;
const newId = () => `n${++counter}`;

function plan(draft: WorkoutDraft, rows = sets, exercises = items, s = session()) {
  return planWorkoutEdit({
    session: s,
    sessionExercises: exercises,
    sets: rows,
    draft,
    now: NOW,
    newId,
  });
}

describe("draftFromWorkout", () => {
  it("lists exercises in order with their current sets", () => {
    const edited = { ...set("a2b", "se1", 1, 235, 5, 8), supersedesId: "a2" };
    const draft = draftFromWorkout(session(), items, [...sets, edited]);
    expect(draft.exercises.map((exercise) => exercise.exerciseId)).toEqual(["squat", "rdl"]);
    expect(draft.exercises[0]?.sets.map((s) => [s.setId, s.weight])).toEqual([
      ["a1", 225],
      ["a2b", 235],
      ["a3", 225],
    ]);
    expect(draft.bodyweight).toBe(182.4);
  });
});

describe("planWorkoutEdit", () => {
  it("writes nothing for an untouched draft", () => {
    const result = plan(draftFromWorkout(session(), items, sets));
    expect(result.session).toBeNull();
    expect(result.sets).toEqual([]);
    expect(result.sessionExercises).toEqual([]);
    expect(result.affectedFrom).toBeNull();
  });

  it("supersedes an edited set instead of updating it (ADR-003)", () => {
    const draft = draftFromWorkout(session(), items, sets);
    const third = draft.exercises[0]?.sets[2];
    if (third) third.weight = 235;
    const result = plan(draft);
    expect(result.sets).toHaveLength(1);
    expect(result.sets[0]).toMatchObject({
      supersedesId: "a3",
      weight: "235",
      completedAt: at(11),
      restSeconds: 90,
    });
    expect(result.setIdMap.get("a3")).toBe(result.sets[0]?.id);
    expect(result.affectedExerciseIds).toEqual(["squat"]);
    expect(result.affectedFrom).toEqual(at(11));
  });

  it("tombstones a removed set and adds a new one after the lift's last set", () => {
    const draft = draftFromWorkout(session(), items, sets);
    const squat = draft.exercises[0];
    if (!squat) throw new Error("no squat");
    squat.sets.splice(1, 1);
    squat.sets.push({ ...squat.sets[0], setId: null } as (typeof squat.sets)[number]);
    const result = plan(draft);
    const tombstone = result.sets.find((row) => row.supersedesId === "a2");
    expect(tombstone?.deletedAt).toEqual(NOW);
    const added = result.sets.find((row) => row.supersedesId === null);
    expect(added).toMatchObject({ sessionExerciseId: "se1", setIndex: 3, restSeconds: null });
    expect(added?.completedAt).toEqual(new Date(at(11).getTime() + 1000));
    const current = resolveCurrentRows([...sets, ...result.sets]).filter((row) => !row.deletedAt);
    expect(current.filter((row) => row.sessionExerciseId === "se1")).toHaveLength(3);
  });

  it("moves every set with the start, so day-keyed reports follow", () => {
    const draft = draftFromWorkout(session(), items, sets);
    const dayEarlier = 24 * 60 * 60_000;
    draft.startedAt = new Date(T0.getTime() - dayEarlier);
    draft.endedAt = new Date(at(50).getTime() - dayEarlier);
    const result = plan(draft);
    expect(result.sets).toHaveLength(4);
    for (const row of result.sets) {
      const original = sets.find((s) => s.id === row.supersedesId);
      expect(row.completedAt.getTime()).toBe((original?.completedAt.getTime() ?? 0) - dayEarlier);
    }
    expect(result.session?.startedAt).toEqual(draft.startedAt);
    expect(result.affectedFrom).toEqual(new Date(at(5).getTime() - dayEarlier));
  });

  it("replaces, reorders and removes exercises", () => {
    const draft = draftFromWorkout(session(), items, sets);
    const [squat, rdl] = draft.exercises;
    if (!squat || !rdl) throw new Error("missing");
    squat.exerciseId = "front-squat";
    draft.exercises = [squat];
    const result = plan(draft);
    const removed = result.sessionExercises.find((row) => row.id === "se2");
    expect(removed?.deletedAt).toEqual(NOW);
    expect(result.sets.find((row) => row.supersedesId === "b1")?.deletedAt).toEqual(NOW);
    expect(result.sessionExercises.find((row) => row.id === "se1")?.exerciseId).toBe("front-squat");
    expect(result.affectedExerciseIds.sort()).toEqual(["front-squat", "rdl", "squat"]);
  });

  it("changes workout-time details on the session", () => {
    const draft = draftFromWorkout(session(), items, sets);
    draft.gymId = "g2";
    draft.intensity = "light";
    draft.bodyweight = 180;
    const result = plan(draft);
    expect(result.session).toMatchObject({ gymId: "g2", intensity: "light", bodyweight: "180" });
    expect(result.affectedExerciseIds.sort()).toEqual(["rdl", "squat"]);
  });

  it("undoes an edit, bringing removed sets back and dropping added ones", () => {
    const before = draftFromWorkout(session(), items, sets);
    const draft = draftFromWorkout(session(), items, sets);
    draft.exercises[0]?.sets.splice(0, 1);
    const second = draft.exercises[0]?.sets[0];
    if (second) second.reps = 3;
    draft.exercises[1]?.sets.push({ ...draft.exercises[1].sets[0], setId: null } as never);
    const first = plan(draft);
    const rows = [...sets, ...first.sets];
    const editedSession = { ...session(), ...(first.session ?? {}) };
    const undo = plan(undoDraftFor(before, first), rows, items, editedSession);
    const current = resolveCurrentRows([...rows, ...undo.sets])
      .filter((row) => !row.deletedAt)
      .map((row) => [row.sessionExerciseId, row.weight, row.reps, row.completedAt.getTime()])
      .sort();
    const original = sets
      .map((row) => [row.sessionExerciseId, row.weight, row.reps, row.completedAt.getTime()])
      .sort();
    expect(current).toEqual(original);
  });
});

describe("workoutDraftProblem", () => {
  const draft = () => draftFromWorkout(session(), items, sets);
  it("accepts the workout as it is", () => {
    expect(workoutDraftProblem(draft(), session(), sets, { now: NOW })).toBeNull();
  });
  it("refuses a future end, an overlap and an end before the last set", () => {
    const future = draft();
    future.endedAt = new Date(NOW.getTime() + 60_000);
    expect(workoutDraftProblem(future, session(), sets, { now: NOW })).toMatch(/future/);
    expect(
      workoutDraftProblem(draft(), session(), sets, { now: NOW, activeStartedAt: at(30) }),
    ).toMatch(/overlaps/);
    const short = draft();
    short.endedAt = at(15);
    expect(workoutDraftProblem(short, session(), sets, { now: NOW })).toMatch(/last set/);
  });
  it("refuses a workout with no sets", () => {
    const empty = draft();
    empty.exercises = [];
    expect(workoutDraftProblem(empty, session(), sets, { now: NOW })).toMatch(/at least one set/);
  });
});

describe("recomputePersonalRecords", () => {
  const history = [
    { id: "x1", weight: 200, reps: 5, completedAt: at(-10_000) },
    { id: "x2", weight: 220, reps: 5, completedAt: at(5) },
    { id: "x3", weight: 215, reps: 5, completedAt: at(10_000) },
  ];
  it("gives a later set the PR once an earlier one is lowered", () => {
    const existing = [{ id: "p1", setId: "x2", kind: "1rm", achievedAt: at(5) }];
    const lowered = history.map((set) =>
      set.id === "x2" ? { ...set, id: "x2b", weight: 205 } : set,
    );
    const result = recomputePersonalRecords({
      history: lowered,
      existing,
      from: at(5),
      repsAtWeight: false,
      eligible: true,
    });
    expect(result.retire.map((pr) => pr.id)).toEqual(["p1"]);
    const added = result.add.map((pr) => `${pr.setId}:${pr.candidate.kind}`).sort();
    expect(added).toContain("x2b:1rm");
    expect(added).toContain("x3:1rm");
  });
  it("keeps PRs that still hold and leaves earlier ones alone", () => {
    const existing = [
      { id: "p0", setId: "x1", kind: "1rm", achievedAt: at(-10_000) },
      { id: "p1", setId: "x2", kind: "1rm", achievedAt: at(5) },
      { id: "p2", setId: "x2", kind: "weight", achievedAt: at(5) },
      { id: "p3", setId: "x2", kind: "volume", achievedAt: at(5) },
    ];
    const result = recomputePersonalRecords({
      history,
      existing,
      from: at(5),
      repsAtWeight: false,
      eligible: true,
    });
    expect(result.retire).toEqual([]);
    expect(result.add).toEqual([]);
  });
});

describe("planPainEdit", () => {
  const row = (id: string, injuryId: string, day: string, painLevel: number) => ({
    id,
    injuryId,
    day,
    painLevel,
    deletedAt: null as Date | null,
  });
  it("sets a new level on the same day", () => {
    const result = planPainEdit(
      [row("c1", "knee", "2026-11-25", 2)],
      "2026-11-25",
      "2026-11-25",
      new Map([["knee", 4]]),
      NOW,
    );
    expect(result.write).toEqual([{ ...row("c1", "knee", "2026-11-25", 4) }]);
  });
  it("moves a check-in with the workout unless the new day has one", () => {
    const checkins = [
      row("c1", "knee", "2026-11-25", 2),
      row("c2", "back", "2026-11-25", 3),
      row("c3", "back", "2026-11-24", 5),
    ];
    const result = planPainEdit(checkins, "2026-11-25", "2026-11-24", new Map(), NOW);
    expect(result.write).toContainEqual(row("c1", "knee", "2026-11-24", 2));
    expect(result.write).toContainEqual({ ...row("c2", "back", "2026-11-25", 3), deletedAt: NOW });
    expect(result.create).toEqual([]);
  });
});
