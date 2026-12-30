import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type JimDatabase, type ProgramRow, createTestDb } from "../../db/schema";
import {
  type ScheduleItem,
  assignSlot,
  fillWeekdays,
  moveToDay,
  patchProgram,
  removeStep,
  saveSchedule,
  setProgramMode,
  weekSchedule,
} from "../schedule";

const PROGRAM = { id: "program", userId: "11111111-1111-1111-1111-111111111111" };

let testDb: JimDatabase;

beforeEach(() => {
  testDb = createTestDb(`jim-schedule-test-${crypto.randomUUID()}`);
});

afterEach(async () => {
  await testDb.delete();
});

function step(
  id: string,
  routineId: string | null,
  position: number,
  weekday: number | null = null,
): ScheduleItem {
  return { id, routineId, position, weekday };
}

function program(overrides: Partial<ProgramRow> = {}): ProgramRow {
  return {
    ...PROGRAM,
    name: "PPL",
    mode: "sequence",
    isActive: false,
    notes: null,
    position: 0,
    durationWeeks: null,
    dprGoal: "both",
    activatedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deviceId: "device-a",
    deletedAt: null,
    serverSeq: 7,
    ...overrides,
  };
}

describe("schedule edits", () => {
  it("adds one step per opened slot, however often it's tapped", () => {
    const slot = { id: "a", weekday: 3 };
    const once = assignSlot([step("x", "legs", 4, 1)], slot, "push");
    expect(once).toContainEqual(step("a", "push", 5, 3));
    expect(assignSlot(once, slot, "pull")).toEqual([
      step("x", "legs", 4, 1),
      step("a", "pull", 5, 3),
    ]);
  });

  it("gives dayless routines the free days from Monday, and leaves rest days alone", () => {
    const items = [
      step("a", "push", 0),
      step("r", null, 1),
      step("b", "pull", 2, 1),
      step("c", "legs", 3),
    ];
    expect(fillWeekdays(items).map((item) => item.weekday)).toEqual([2, null, 1, 3]);
  });

  it("leaves routines past a full week without a day", () => {
    const items = Array.from({ length: 8 }, (_, i) => step(`s${i}`, "push", i));
    expect(fillWeekdays(items).map((item) => item.weekday)).toEqual([1, 2, 3, 4, 5, 6, 0, null]);
  });

  it("lists every workout: two on a day, and the ones with no day", () => {
    const items = [
      step("a", "push", 1, 0),
      step("b", "abs", 0, 0),
      step("c", "legs", 2),
      step("r", null, 3, 2),
    ];
    const { days, unscheduled } = weekSchedule(items, [0, 1, 2]);
    expect(days.map((day) => day.items.map((item) => item.id))).toEqual([["b", "a"], [], []]);
    expect(unscheduled.map((item) => item.id)).toEqual(["c"]);
  });
});

describe("saving a schedule (against Dexie)", () => {
  it("applies quick edits one after another and writes only what changed", async () => {
    await Promise.all([
      saveSchedule(PROGRAM, (all) => assignSlot(all, { id: "a", weekday: 1 }, "push"), testDb),
      saveSchedule(PROGRAM, (all) => assignSlot(all, { id: "b", weekday: 2 }, "pull"), testDb),
    ]);
    const rows = await testDb.programRoutines.orderBy("id").toArray();
    expect(rows.map((row) => row.position).sort()).toEqual([0, 1]);

    await testDb.outbox.clear();
    await saveSchedule(PROGRAM, (all) => moveToDay(all, "a", 5), testDb);
    expect(await testDb.outbox.count()).toBe(1);
    expect((await testDb.programRoutines.get("a"))?.weekday).toBe(5);
  });

  it("tombstones a removed step, and brings the same row back when it's picked again", async () => {
    const slot = { id: "a", weekday: 1 };
    await saveSchedule(PROGRAM, (all) => assignSlot(all, slot, "push"), testDb);
    await saveSchedule(PROGRAM, (all) => removeStep(all, "a"), testDb);
    expect((await testDb.programRoutines.get("a"))?.deletedAt).toBeInstanceOf(Date);

    await saveSchedule(PROGRAM, (all) => assignSlot(all, slot, "legs"), testDb);
    expect(await testDb.programRoutines.get("a")).toMatchObject({
      routineId: "legs",
      deletedAt: null,
    });
    expect(await testDb.programRoutines.count()).toBe(1);
  });

  it("gives routines days when a program turns weekly, and keeps the order for going back", async () => {
    await testDb.programs.put(program());
    await saveSchedule(
      PROGRAM,
      () => [step("a", "push", 0), step("r", null, 1), step("b", "pull", 2)],
      testDb,
    );
    await setProgramMode(PROGRAM, "weekly", testDb);
    expect((await testDb.programs.get("program"))?.mode).toBe("weekly");
    expect((await testDb.programRoutines.get("b"))?.weekday).toBe(2);

    await setProgramMode(PROGRAM, "sequence", testDb);
    const rows = await testDb.programRoutines.toArray();
    expect(rows.sort((x, y) => x.position - y.position).map((row) => row.id)).toEqual([
      "a",
      "r",
      "b",
    ]);
  });

  it("starts the week count when an active program first gets a length", async () => {
    await testDb.programs.put(program({ isActive: true }));
    await patchProgram("program", { name: "New" }, testDb);
    expect((await testDb.programs.get("program"))?.activatedAt).toBeNull();
    await patchProgram("program", { durationWeeks: 8 }, testDb);
    expect(await testDb.programs.get("program")).toMatchObject({
      name: "New",
      durationWeeks: 8,
      activatedAt: expect.any(Date),
    });
  });
});
