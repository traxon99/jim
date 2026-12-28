import type { ExerciseRow, PersonalRecordRow, SessionExerciseRow, SetRow } from "@/lib/db/schema";
import { describe, expect, it } from "vitest";
import { coopCodeFromText, isCoopPagePath } from "../link";
import { buildCoopState } from "../state";
import type { CoopMember, CoopView } from "../types";
import { newCoopEvents } from "../use-coop-live";

const row = (id: string, exerciseId: string, position: number) =>
  ({ id, exerciseId, position, sessionId: "s", deletedAt: null }) as SessionExerciseRow;
const exercise = (id: string, slug: string, name: string) => ({ id, slug, name }) as ExerciseRow;
const set = (
  id: string,
  sessionExerciseId: string,
  setIndex: number,
  weight: number,
  reps: number,
  minute: number,
  kind: SetRow["kind"] = "working",
) =>
  ({
    id,
    sessionExerciseId,
    setIndex,
    weight: String(weight),
    reps,
    kind,
    deletedAt: null,
    completedAt: new Date(Date.UTC(2026, 11, 28, 21, minute)),
  }) as SetRow;

describe("buildCoopState", () => {
  const items = [row("a", "row", 0), row("b", "pull", 1)];
  const exerciseById = new Map([
    ["row", exercise("row", "bent-over-barbell-row", "Bent Over Barbell Row")],
    ["pull", exercise("pull", "wide-grip-lat-pulldown", "Wide-Grip Lat Pulldown")],
  ]);
  const base = {
    units: "lb" as const,
    items,
    exerciseById,
    plannedById: new Map([
      ["a", 3],
      ["b", 3],
    ]),
    restSecondsFor: (id: string) => (id === "a" ? 120 : 90),
    finished: false,
    records: [] as PersonalRecordRow[],
  };

  it("counts working sets against the plan and stays on the lift being worked", () => {
    const state = buildCoopState({
      ...base,
      sets: [set("w", "a", 0, 95, 10, 0, "warmup"), set("1", "a", 1, 155, 8, 2)],
    });
    expect(state).toMatchObject({
      setsDone: 1,
      setsPlanned: 6,
      current: "bent-over-barbell-row",
      restSeconds: 120,
      lastSetAt: "2026-12-28T21:02:00.000Z",
    });
    expect(state.lifts[0]?.sets).toEqual([{ weight: 155, reps: 8 }]);
    expect(state.lifts[1]?.sets).toEqual([]);
  });

  it("moves on to the next open lift once one is done", () => {
    const state = buildCoopState({
      ...base,
      sets: [set("1", "a", 0, 155, 8, 1), set("2", "a", 1, 155, 8, 3), set("3", "a", 2, 155, 7, 5)],
    });
    expect(state.current).toBe("wide-grip-lat-pulldown");
  });

  it("shares the PRs this workout's sets set, once each", () => {
    const records = [
      { id: "p1", setId: "2", kind: "weight", achievedAt: new Date(), deletedAt: null },
      { id: "p2", setId: "2", kind: "1rm", achievedAt: new Date(), deletedAt: null },
      { id: "p3", setId: "old", kind: "1rm", achievedAt: new Date(), deletedAt: null },
    ] as PersonalRecordRow[];
    const state = buildCoopState({
      ...base,
      records,
      sets: [set("1", "a", 0, 155, 8, 1), set("2", "a", 1, 165, 8, 3)],
    });
    expect(state.prs).toEqual([
      {
        id: "2",
        lift: "Bent Over Barbell Row",
        weight: 165,
        reps: 8,
        at: "2026-12-28T21:03:00.000Z",
      },
    ]);
  });

  it("leaves the plan unknown when a lift has none", () => {
    const state = buildCoopState({ ...base, plannedById: new Map([["a", 3]]), sets: [] });
    expect(state.setsPlanned).toBeNull();
  });
});

describe("co-op links", () => {
  it("finds the code in a link or on its own", () => {
    expect(coopCodeFromText("https://jim.example/coop/K7Q4FABC")).toBe("K7Q4FABC");
    expect(coopCodeFromText("join me https://jim.example/coop/k7q4fabc?x=1")).toBe("K7Q4FABC");
    expect(coopCodeFromText(" k7q4fabc ")).toBe("K7Q4FABC");
    expect(coopCodeFromText("https://jim.example/share/abc")).toBeNull();
  });

  it("knows a link's own page", () => {
    expect(isCoopPagePath("/coop/K7Q4FABC")).toBe(true);
    expect(isCoopPagePath("/coop/K7Q4FABC/extra")).toBe(false);
  });
});

describe("newCoopEvents", () => {
  const now = new Date("2026-12-28T21:30:00.000Z");
  const friend = {
    userId: "f",
    username: "sarah",
    avatar: null,
    isHost: false,
    isMe: false,
    joinedAt: now.toISOString(),
    left: false,
    stateAt: now.toISOString(),
    state: {
      units: "lb",
      setsDone: 2,
      setsPlanned: 12,
      current: null,
      lastSetAt: null,
      restSeconds: 90,
      finished: false,
      lifts: [],
      prs: [
        { id: "new", lift: "Row", weight: 95, reps: 12, at: "2026-12-28T21:29:30.000Z" },
        { id: "old", lift: "Row", weight: 95, reps: 10, at: "2026-12-28T21:00:00.000Z" },
      ],
    },
  } satisfies CoopMember;
  const view = {
    members: [friend],
    cheers: [{ id: "c1", fromId: "f", emoji: "👊", at: "2026-12-28T21:29:50.000Z" }],
  } as unknown as CoopView;

  it("shows each fresh PR and cheer once", () => {
    const seen = new Set<string>();
    const first = newCoopEvents(view, seen, now);
    expect(first.map((event) => event.kind)).toEqual(["pr", "cheer"]);
    expect(newCoopEvents(view, seen, now)).toEqual([]);
  });
});
