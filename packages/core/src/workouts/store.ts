import type {
  AccountSettings,
  BodyMeasurementRow,
  ExercisePreferenceRow,
  ExerciseRow,
  PersonalRecordRow,
  RoutineExerciseRow,
  RoutineRow,
  SessionExerciseRow,
  SessionRow,
  SetRow,
  SickDayRow,
} from "./rows";

/** The tables the shared actions touch. */
export interface WorkoutTables {
  sessions: SessionRow;
  sessionExercises: SessionExerciseRow;
  sets: SetRow;
  personalRecords: PersonalRecordRow;
  exercises: ExerciseRow;
  routines: RoutineRow;
  routineExercises: RoutineExerciseRow;
  exercisePreferences: ExercisePreferenceRow;
  bodyMeasurements: BodyMeasurementRow;
  sickDays: SickDayRow;
}

/** The parent ids rows are looked up by. Both clients index every one of them. */
export interface WorkoutIndexes {
  sessionExercises: "sessionId" | "exerciseId";
  sets: "sessionExerciseId";
  routineExercises: "routineId";
}

/**
 * What the workout actions need from a client's local database, so logging a
 * set follows one set of rules on the web (Dexie) and native (SQLite).
 */
export interface WorkoutStore {
  get<K extends keyof WorkoutTables>(table: K, id: string): Promise<WorkoutTables[K] | undefined>;
  all<K extends keyof WorkoutTables>(table: K): Promise<WorkoutTables[K][]>;
  /** Every row, tombstones included, whose `field` is one of `ids`. */
  where<K extends keyof WorkoutIndexes>(
    table: K,
    field: WorkoutIndexes[K],
    ids: readonly string[],
  ): Promise<WorkoutTables[K][]>;
  /** Writes a row and queues it for the server, in one transaction. */
  put<K extends keyof WorkoutTables>(table: K, row: WorkoutTables[K]): Promise<void>;
  deviceId(): Promise<string>;
  /** The cached settings, or the defaults before the first sync. */
  settings(): Promise<AccountSettings>;
}
