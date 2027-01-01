import { type RoutineKind, isWarmupRoutine } from "../warmups/category";
import {
  type NextWorkout,
  type ProgramItemLike,
  type ProgramMode,
  suggestNextWorkout,
} from "./next-workout";

/**
 * What a program suggests next. A routine deleted out from under the program
 * just drops out of it, and a warm-up is never a workout of its own — it's
 * paired with a routine. Rest days (no routine) stay in.
 */
export function programSuggestion<
  T extends ProgramItemLike,
  R extends { id: string; deletedAt: Date | null; kind?: RoutineKind | null },
>(input: {
  mode: ProgramMode;
  /** The program's own steps. */
  items: readonly T[];
  sessions: Parameters<typeof suggestNextWorkout>[0]["sessions"];
  routines: readonly R[];
  now: Date;
}): { next: NextWorkout<T> | null; routine: R | null; items: T[] } {
  const live = new Set(
    input.routines.filter((r) => !r.deletedAt && !isWarmupRoutine(r)).map((r) => r.id),
  );
  const items = input.items.filter((item) => item.routineId === null || live.has(item.routineId));
  const next = suggestNextWorkout({
    mode: input.mode,
    items,
    sessions: input.sessions,
    now: input.now,
  });
  const routine = next ? (input.routines.find((r) => r.id === next.routineId) ?? null) : null;
  return { next, routine, items };
}

/**
 * Whether today is a rest day in the program: a sequence resting before it
 * carries on, or a weekly day with nothing scheduled. A weekly day whose
 * workouts are all done isn't a rest day — you trained.
 */
export function isRestDay(next: Pick<NextWorkout, "reason" | "doneToday">): boolean {
  return next.reason === "rest" || (next.reason === "next-scheduled" && !next.doneToday);
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long" });

/** "Tomorrow", else the weekday. */
export function upcomingDayLabel(date: Date, now: Date): string {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return date.getTime() === tomorrow.getTime() ? "Tomorrow" : WEEKDAY.format(date);
}

/** Heading for a workout to do — rest days get their own card instead. */
export function upNextHeading(next: NextWorkout, now: Date): string {
  switch (next.reason) {
    case "sequence":
    case "rest":
      return "Up next";
    case "scheduled-today":
      return "Today";
    case "next-scheduled":
      if (!next.doneToday) return "Up next";
      return `Done for today · Next: ${next.date ? upcomingDayLabel(next.date, now) : "Next"}`;
  }
}
