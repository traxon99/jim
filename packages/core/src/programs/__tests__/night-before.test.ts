import { describe, expect, it } from "vitest";
import type { ProgramItemLike, SessionLike } from "../next-workout";
import {
  formatReminderTime,
  nightBeforeBody,
  parseReminderTime,
  planNightBeforeReminders,
  smartReminderTime,
  usualStartMinutes,
} from "../night-before";

function weekly(...entries: [string | null, number][]): ProgramItemLike[] {
  return entries.map(([routineId, weekday], position) => ({
    routineId,
    position,
    weekday,
    deletedAt: null,
  }));
}

/** A finished workout starting at a local time. */
function session(routineId: string, y: number, m: number, d: number, h: number, min = 0) {
  const startedAt = new Date(y, m - 1, d, h, min);
  return {
    routineId,
    startedAt,
    endedAt: new Date(startedAt.getTime() + 3_000_000),
    deletedAt: null,
  } satisfies SessionLike;
}

// Saturday 2027-01-02, 10 AM local.
const NOW = new Date(2027, 0, 2, 10, 0);
// Pull Tue (2), Legs Thu (4), Push Sat (6), rest Mon (1).
const PROGRAM = weekly(["pull", 2], ["legs", 4], ["push", 6], [null, 1]);
const EIGHT = { hour: 20, minute: 0 };

describe("planNightBeforeReminders", () => {
  it("reminds the evening before each training day of the next week", () => {
    const plan = planNightBeforeReminders({
      mode: "weekly",
      items: PROGRAM,
      sessions: [],
      sickDays: new Set(),
      time: EIGHT,
      now: NOW,
    });
    expect(plan.map((r) => [r.forDay, r.routineId])).toEqual([
      ["2027-01-05", "pull"],
      ["2027-01-07", "legs"],
      ["2027-01-09", "push"],
    ]);
    expect(plan[0]?.remindAt).toEqual(new Date(2027, 0, 4, 20, 0));
  });

  it("gives a sequence program nothing", () => {
    expect(
      planNightBeforeReminders({
        mode: "sequence",
        items: PROGRAM,
        sessions: [],
        sickDays: new Set(),
        time: EIGHT,
        now: NOW,
      }),
    ).toEqual([]);
  });

  it("skips sick days, the program's end and passed reminder times", () => {
    const plan = planNightBeforeReminders({
      mode: "weekly",
      items: PROGRAM,
      sessions: [],
      sickDays: new Set(["2027-01-05"]),
      time: EIGHT,
      now: NOW,
      endsAt: new Date(2027, 0, 9),
    });
    expect(plan.map((r) => r.routineId)).toEqual(["legs"]);

    // Friday 9 PM: tomorrow's 8 PM reminder has already passed.
    const late = planNightBeforeReminders({
      mode: "weekly",
      items: PROGRAM,
      sessions: [],
      sickDays: new Set(),
      time: EIGHT,
      now: new Date(2027, 0, 8, 21, 0),
    });
    expect(late[0]?.forDay).toBe("2027-01-12");
  });

  it("skips a routine already done on the evening it would be reminded", () => {
    // Monday 6 PM: Pull Day done a day early, before Monday's 8 PM reminder.
    const plan = planNightBeforeReminders({
      mode: "weekly",
      items: PROGRAM,
      sessions: [session("pull", 2027, 1, 4, 18)],
      sickDays: new Set(),
      time: EIGHT,
      now: new Date(2027, 0, 4, 19, 0),
    });
    expect(plan[0]?.routineId).toBe("legs");
  });
});

describe("smartReminderTime", () => {
  it("is 8 PM with nothing to learn from", () => {
    expect(smartReminderTime([])).toEqual({ hour: 20, minute: 0 });
  });

  it("is about two hours after the usual start, kept in the evening", () => {
    const evening = [18, 18, 19].map((h, i) => session("push", 2026, 12, 20 + i, h));
    expect(usualStartMinutes(evening)).toBe(18 * 60);
    expect(smartReminderTime(evening)).toEqual({ hour: 20, minute: 0 });

    const morning = [6, 6, 7].map((h, i) => session("push", 2026, 12, 20 + i, h));
    expect(smartReminderTime(morning)).toEqual({ hour: 19, minute: 0 });

    const night = [21, 22, 22].map((h, i) => session("push", 2026, 12, 20 + i, h));
    expect(smartReminderTime(night)).toEqual({ hour: 21, minute: 30 });
  });
});

describe("formatting", () => {
  it("reads and writes reminder times", () => {
    expect(parseReminderTime("20:30")).toEqual({ hour: 20, minute: 30 });
    expect(parseReminderTime("25:00")).toBeNull();
    expect(parseReminderTime(null)).toBeNull();
    expect(formatReminderTime({ hour: 20, minute: 0 })).toBe("8 PM");
    expect(formatReminderTime({ hour: 21, minute: 30 })).toBe("9:30 PM");
  });

  it("builds the push's line", () => {
    expect(nightBeforeBody({ target: "Barbell Row 160 × 8 ↑", lifts: 4, minutes: 50 })).toBe(
      "Barbell Row 160 × 8 ↑ · 4 lifts · ~50 min",
    );
    expect(nightBeforeBody({ target: null, lifts: 1, minutes: null })).toBe("1 lift");
  });
});
