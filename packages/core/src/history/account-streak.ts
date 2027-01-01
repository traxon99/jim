import { dayKeyNoon, sickDayKeys } from "../sick-days";
import type { ProgramRow, SessionRow, SickDayRow } from "../workouts/rows";
import {
  type StreakProgram,
  type TrainingStreak,
  trainingStreak,
  weeklyStreakTarget,
} from "./achievements";

/** The weekly streak from this device's rows: finished workouts against the active program. */
export function accountStreak(input: {
  sessions: readonly Pick<SessionRow, "startedAt" | "endedAt" | "deletedAt">[];
  programs: readonly Pick<ProgramRow, "id" | "mode" | "isActive" | "deletedAt">[];
  programRoutines: readonly (StreakProgram["items"][number] & { programId: string })[];
  sickDays: readonly Pick<SickDayRow, "day" | "deletedAt">[];
  weekStart: number;
  now: Date;
}): TrainingStreak {
  const active = input.programs.find((program) => program.isActive && !program.deletedAt);
  return trainingStreak(
    input.sessions.flatMap((s) => (s.endedAt && !s.deletedAt ? [s.startedAt] : [])),
    weeklyStreakTarget(
      active
        ? {
            mode: active.mode,
            items: input.programRoutines.filter((item) => item.programId === active.id),
          }
        : null,
    ),
    input.weekStart,
    input.now,
    undefined,
    sickDayKeys(input.sickDays).map(dayKeyNoon),
  );
}
