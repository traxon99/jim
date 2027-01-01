import { type JimDatabase, type SickDayRow, db } from "@/lib/db/schema";
import { workoutStore } from "@/lib/sessions/store";
import { type MarkSickDayInput, markSickDay as mark, unmarkSickDay as unmark } from "@jim/core";

/**
 * Sick days (issue #779, CONTEXT.md): a local day the user marks as sick.
 * Outbox rows like injuries, so marking works offline and syncs. A sick day
 * never changes a workout; it excuses the day from the weekly streak and
 * pushes a PRP block's end back.
 */

/** Marks `day` as sick; marking a day that's already sick updates its note. */
export const markSickDay = (
  input: MarkSickDayInput,
  database: JimDatabase = db,
): Promise<SickDayRow> => mark(workoutStore(database), input);

/** Unmarks `day` on every row that marked it. */
export const unmarkSickDay = (day: string, database: JimDatabase = db): Promise<void> =>
  unmark(workoutStore(database), day);
