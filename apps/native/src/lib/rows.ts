import type { gyms, programRoutines } from "@jim/db";

export type {
  AccountSettings,
  ExerciseRow,
  PersonalRecordRow,
  ProgramRow,
  RoutineExerciseRow,
  RoutineRow,
  SessionExerciseRow,
  SessionRow,
  SetRow,
} from "@jim/core";

// Tables core's workout logic doesn't touch come straight from the Drizzle
// schema (type-only: nothing server-side reaches the app).
export type GymRow = typeof gyms.$inferSelect;
export type ProgramRoutineRow = typeof programRoutines.$inferSelect;
