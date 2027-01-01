import { mutate } from "@/lib/db/mutate";
import {
  type JimDatabase,
  type ProgramRoutineRow,
  type ProgramRow,
  type SessionRow,
  db,
} from "@/lib/db/schema";
import { getDeviceId } from "@/lib/sync/engine";
import { type ProgramMode, dateKey } from "@jim/core";

/** One step of a program: a routine or a rest day (`routineId` null, #366). */
export type ScheduleItem = Pick<ProgramRoutineRow, "id" | "routineId" | "position" | "weekday">;

/**
 * Where the day sheet puts its pick (#1023). The id is fixed when the sheet
 * opens, so tapping twice, or changing the pick, writes one step, not two.
 */
export interface ScheduleSlot {
  id: string;
  /** The day it was opened from; null for a step in a sequence. */
  weekday: number | null;
}

/** Days free of a workout, Monday first, for routines that have no day yet. */
const FILL_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

function nextPosition(items: readonly ScheduleItem[]): number {
  return items.length === 0 ? 0 : Math.max(...items.map((item) => item.position)) + 1;
}

/** Puts a routine (or, with null, a rest day) in the slot, adding its step if it's new. */
export function assignSlot(
  items: readonly ScheduleItem[],
  slot: ScheduleSlot,
  routineId: string | null,
): ScheduleItem[] {
  if (items.some((item) => item.id === slot.id)) {
    return items.map((item) => (item.id === slot.id ? { ...item, routineId } : item));
  }
  return [
    ...items,
    { id: slot.id, routineId, weekday: slot.weekday, position: nextPosition(items) },
  ];
}

export function removeStep(items: readonly ScheduleItem[], id: string): ScheduleItem[] {
  return items.filter((item) => item.id !== id);
}

export function moveToDay(
  items: readonly ScheduleItem[],
  id: string,
  weekday: number | null,
): ScheduleItem[] {
  return items.map((item) => (item.id === id ? { ...item, weekday } : item));
}

/**
 * Gives each routine without a day a free one, in order from Monday, when a
 * program becomes weekly. Nothing else changes, so switching back to In order
 * keeps the order and its rest days. Routines past the seventh stay dayless.
 * `isLive` leaves out steps whose routine was deleted: they stay in the table
 * but aren't shown, so they mustn't hold a day.
 */
export function fillWeekdays(
  items: readonly ScheduleItem[],
  isLive: (routineId: string) => boolean = () => true,
): ScheduleItem[] {
  const taken = new Set(
    items.flatMap((item) =>
      item.routineId && item.weekday !== null && isLive(item.routineId) ? [item.weekday] : [],
    ),
  );
  const free: number[] = FILL_ORDER.filter((day) => !taken.has(day));
  const days = new Map<string, number>();
  for (const item of [...items].sort((a, b) => a.position - b.position)) {
    if (!item.routineId || item.weekday !== null || !isLive(item.routineId)) continue;
    const day = free.shift();
    if (day === undefined) break;
    days.set(item.id, day);
  }
  return items.map((item) => {
    const weekday = days.get(item.id);
    return weekday === undefined ? item : { ...item, weekday };
  });
}

export interface ScheduleDay {
  weekday: number;
  /** The day's workouts in program order; empty is a rest day. */
  items: ScheduleItem[];
}

/** A weekly program's seven days, plus its routines that have no day. */
export function weekSchedule(
  items: readonly ScheduleItem[],
  weekdayOrder: readonly number[],
): { days: ScheduleDay[]; unscheduled: ScheduleItem[] } {
  const workouts = [...items]
    .filter((item) => item.routineId !== null)
    .sort((a, b) => a.position - b.position);
  return {
    days: weekdayOrder.map((weekday) => ({
      weekday,
      items: workouts.filter((item) => item.weekday === weekday),
    })),
    unscheduled: workouts.filter((item) => item.weekday === null),
  };
}

/**
 * The steps done so far this week in a weekly program: a finished workout of
 * the step's routine, started on its day. Two workouts on one day each count.
 */
export function doneThisWeek(
  items: readonly ScheduleItem[],
  weekdayOrder: readonly number[],
  today: Date,
  sessions: readonly Pick<SessionRow, "routineId" | "startedAt" | "endedAt" | "deletedAt">[],
): Set<string> {
  const finished = new Set(
    sessions.flatMap((session) =>
      session.endedAt && !session.deletedAt && session.routineId
        ? [`${session.routineId} ${dateKey(session.startedAt)}`]
        : [],
    ),
  );
  const todayIndex = weekdayOrder.indexOf(today.getDay());
  return new Set(
    items.flatMap((item) => {
      if (!item.routineId || item.weekday === null) return [];
      const offset = weekdayOrder.indexOf(item.weekday) - todayIndex;
      const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
      return offset <= 0 && finished.has(`${item.routineId} ${dateKey(day)}`) ? [item.id] : [];
    }),
  );
}

/**
 * Saves an edit to a program's steps. The edit runs on the rows as stored, in
 * one transaction, so quick taps apply one after another instead of each
 * starting from the same rendered list. Only steps it changed are written.
 */
export async function saveSchedule(
  program: { id: string; userId: string },
  edit: (items: ScheduleItem[]) => ScheduleItem[],
  database: JimDatabase = db,
): Promise<void> {
  const deviceId = await getDeviceId(database);
  const now = new Date();
  await database.transaction("rw", database.programRoutines, database.outbox, async () => {
    const rows = await database.programRoutines.where("programId").equals(program.id).toArray();
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const before = rows
      .filter((row) => !row.deletedAt)
      .sort((a, b) => a.position - b.position)
      .map(({ id, routineId, position, weekday }) => ({ id, routineId, position, weekday }));
    const after = edit(before);
    const kept = new Set(after.map((item) => item.id));

    for (const item of after) {
      const row = rowById.get(item.id);
      if (
        row &&
        !row.deletedAt &&
        row.routineId === item.routineId &&
        row.position === item.position &&
        row.weekday === item.weekday
      ) {
        continue;
      }
      await mutate(
        "programRoutines",
        {
          serverSeq: 0,
          ...row,
          ...item,
          userId: program.userId,
          programId: program.id,
          updatedAt: now,
          deviceId,
          deletedAt: null,
        },
        database,
      );
    }
    for (const item of before) {
      const row = rowById.get(item.id);
      if (!row || kept.has(item.id)) continue;
      await mutate(
        "programRoutines",
        { ...row, deletedAt: now, updatedAt: now, deviceId },
        database,
      );
    }
  });
}

/** Changes some of a program's own fields, on top of the row as stored. No change, no write. */
export async function patchProgram(
  programId: string,
  patch: Partial<Pick<ProgramRow, "name" | "mode" | "notes" | "durationWeeks" | "dprGoal">>,
  database: JimDatabase = db,
): Promise<void> {
  const deviceId = await getDeviceId(database);
  await database.transaction("rw", database.programs, database.outbox, async () => {
    const program = await database.programs.get(programId);
    if (!program || program.deletedAt) return;
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).some(
      (key) => patch[key] !== program[key],
    );
    if (!changed) return;
    const now = new Date();
    const next = { ...program, ...patch };
    // An already-active program getting a length for the first time starts its
    // week count now.
    const startsCount = next.isActive && next.durationWeeks && !next.activatedAt;
    await mutate(
      "programs",
      { ...next, activatedAt: startsCount ? now : next.activatedAt, updatedAt: now, deviceId },
      database,
    );
  });
}

/** Switches how a program suggests workouts, giving its routines days for a weekly one. */
export async function setProgramMode(
  program: { id: string; userId: string },
  mode: ProgramMode,
  database: JimDatabase = db,
): Promise<void> {
  // One transaction, so tapping the other mode right after can't land halfway.
  await database.transaction(
    "rw",
    [
      database.programs,
      database.programRoutines,
      database.routines,
      database.outbox,
      database.syncMeta,
    ],
    async () => {
      if ((await database.programs.get(program.id))?.mode === mode) return;
      if (mode === "weekly") {
        const live = new Set(
          (await database.routines.toArray()).filter((r) => !r.deletedAt).map((r) => r.id),
        );
        await saveSchedule(program, (all) => fillWeekdays(all, (id) => live.has(id)), database);
      }
      await patchProgram(program.id, { mode }, database);
    },
  );
}
