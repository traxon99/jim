/**
 * The local schema, one entry per version. Never edit a shipped entry: a new
 * synced table is a new entry, which also makes the next pull start over to
 * fetch that table's rows (issue #501).
 *
 * Each synced table keeps its row as the JSON the server sent, not as columns.
 * A push sends the whole row back, so a column this build doesn't know yet has
 * to survive the round trip rather than be dropped.
 */
const V1_TABLES = [
  "routines",
  "routineExercises",
  "sessions",
  "sessionExercises",
  "sets",
  "personalRecords",
  "bodyMeasurements",
  "exercises",
  "programs",
  "programRoutines",
  "dprBlocks",
  "dprBlockLifts",
  "gyms",
  "injuries",
  "painCheckins",
  "sickDays",
  "exercisePreferences",
  "progressPhotos",
  "gymCards",
  "partnerSets",
];

const syncedTable = (name: string) =>
  `CREATE TABLE "${name}" (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL) WITHOUT ROWID;`;

/** The parent ids rows are looked up by (`SqliteStore.where`). */
export const INDEXED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  sessionExercises: ["sessionId", "exerciseId"],
  sets: ["sessionExerciseId"],
  routineExercises: ["routineId"],
};

export const MIGRATIONS: readonly string[] = [
  [
    ...V1_TABLES.map(syncedTable),
    `CREATE TABLE outbox (
      id TEXT PRIMARY KEY NOT NULL,
      table_name TEXT NOT NULL,
      entity TEXT NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;`,
    "CREATE TABLE kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) WITHOUT ROWID;",
  ].join("\n"),
  [
    `CREATE INDEX "sessionExercises_sessionId" ON "sessionExercises" (json_extract(data, '$.sessionId'));`,
    `CREATE INDEX "sessionExercises_exerciseId" ON "sessionExercises" (json_extract(data, '$.exerciseId'));`,
    `CREATE INDEX "sets_sessionExerciseId" ON "sets" (json_extract(data, '$.sessionExerciseId'));`,
    `CREATE INDEX "routineExercises_routineId" ON "routineExercises" (json_extract(data, '$.routineId'));`,
  ].join("\n"),
];
