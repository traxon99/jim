"use client";

import { type ProgramRoutineRow, type ProgramRow, type RoutineRow, db } from "@/lib/db/schema";
import { useToday } from "@/lib/pwa/use-today";
import { type NextWorkout, programSuggestion } from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";

export interface ProgramSuggestion {
  program: ProgramRow;
  next: NextWorkout<ProgramRoutineRow> | null;
  routine: RoutineRow | null;
  /** The program's steps whose routine still exists, rest days included. */
  items: ProgramRoutineRow[];
}

/**
 * Live suggestion for a program — the active one when `programId` is
 * omitted. `undefined` while loading, `null` when there's no such program.
 */
export function useNextWorkout(programId?: string): ProgramSuggestion | null | undefined {
  // Re-suggest when the app resumes on a new day (docs/LESSONS.md, #523).
  const today = useToday();
  return useLiveQuery(async () => {
    const program = programId
      ? await db.programs.get(programId)
      : (await db.programs.toArray()).find((p) => p.isActive && !p.deletedAt);
    if (!program || program.deletedAt) return null;

    const [allItems, sessions, routines] = await Promise.all([
      db.programRoutines.where("programId").equals(program.id).toArray(),
      db.sessions.toArray(),
      db.routines.toArray(),
    ]);
    return {
      program,
      ...programSuggestion({
        mode: program.mode,
        items: allItems,
        sessions,
        routines,
        now: today,
      }),
    };
  }, [programId, today]);
}
