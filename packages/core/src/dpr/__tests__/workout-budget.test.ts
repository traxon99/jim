import { describe, expect, it } from "vitest";
import { PRP_MAX_ADDED_SETS_PER_WORKOUT } from "../presets";
import { budgetAddedSets } from "../workout-budget";

describe("PRP's added sets per workout (#964)", () => {
  it("adds at most two sets to a workout, however many lifts ask", () => {
    expect(PRP_MAX_ADDED_SETS_PER_WORKOUT).toBe(2);
    const asks = Array.from({ length: 6 }, () => ({ extra: 1, priority: "focused" as const }));
    expect(budgetAddedSets(asks)).toEqual([1, 1, 0, 0, 0, 0]);
  });

  it("gives a volume rung first, then pushed lifts, then other PRP lifts, then the rest", () => {
    expect(
      budgetAddedSets([
        { extra: 1, priority: "other" },
        { extra: 1, priority: "focused" },
        { extra: 1, priority: "pushed" },
        { extra: 1, priority: "rung" },
      ]),
    ).toEqual([0, 0, 1, 1]);
  });

  it("spreads sets one at a time, so two lifts asking for one beat one asking for two", () => {
    expect(
      budgetAddedSets([
        { extra: 2, priority: "pushed" },
        { extra: 1, priority: "pushed" },
      ]),
    ).toEqual([1, 1]);
    expect(budgetAddedSets([{ extra: 2, priority: "pushed" }])).toEqual([2]);
  });

  it("gives nothing to lifts that ask for nothing, and stops at the budget given", () => {
    expect(
      budgetAddedSets([
        { extra: 0, priority: "rung" },
        { extra: 3, priority: "other" },
      ]),
    ).toEqual([0, 2]);
    expect(budgetAddedSets([{ extra: 3, priority: "rung" }], 1)).toEqual([1]);
    expect(budgetAddedSets([{ extra: 3, priority: "rung" }], 0)).toEqual([0]);
  });
});
