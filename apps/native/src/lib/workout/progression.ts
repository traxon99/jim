import {
  DEFAULT_SETTINGS,
  type DprSourceRows,
  type Progression,
  buildDprContext,
  buildDprSnapshot,
  defaultRepRange,
  ruleOf,
} from "@jim/core";
import { META_TOPIC, type SqliteStore, type StoreTopic } from "../db/sqlite-store";
import { SETTINGS_TOPIC, readSettings } from "../settings";

type Row<K extends keyof DprSourceRows> = NonNullable<DprSourceRows[K]>[number];
type Input = Parameters<typeof buildDprContext>[0];

/** What the calls read, besides history: a change to one of these re-reads it. */
export const PROGRESSION_TOPICS = [
  META_TOPIC,
  SETTINGS_TOPIC,
  "sessions",
  "routines",
  "routineExercises",
  "sickDays",
  "dprBlocks",
  "dprBlockLifts",
  "injuries",
  "programs",
  "exercisePreferences",
] as const satisfies readonly StoreTopic[];

export async function loadProgression(store: SqliteStore, now: Date): Promise<Progression> {
  const settings = await readSettings(store);
  const routineExercises = await store.all<
    Row<"routineExercises"> & { progressionRule?: never; deletedAt: Date | null }
  >("routineExercises");
  const hasRules = routineExercises.some((item) => !item.deletedAt && ruleOf(item) !== null);
  if (!settings.dprEnabled && !hasRules) return { dpr: null, snapshot: null };

  const [sessions, sessionExercises, sets, routines, sickDays] = await Promise.all([
    store.all<Row<"sessions">>("sessions"),
    store.all<Row<"sessionExercises">>("sessionExercises"),
    store.all<Row<"sets">>("sets"),
    store.all<Row<"routines">>("routines"),
    store.all<Row<"sickDays">>("sickDays"),
  ]);
  const snapshot = buildDprSnapshot(
    { sessions, sessionExercises, sets, routines, routineExercises, sickDays },
    defaultRepRange(settings.dprEnabled ? settings : DEFAULT_SETTINGS),
  );
  if (!settings.dprEnabled) return { dpr: null, snapshot };

  const [blocks, lifts, exercises, injuries, programs, preferences] = await Promise.all([
    store.all<Input["blocks"][number]>("dprBlocks"),
    store.all<Input["lifts"][number]>("dprBlockLifts"),
    store.all<Input["exercises"][number]>("exercises"),
    store.all<NonNullable<Input["injuries"]>[number]>("injuries"),
    store.all<NonNullable<Input["programs"]>[number]>("programs"),
    store.all<NonNullable<Input["preferences"]>[number]>("exercisePreferences"),
  ]);
  const dpr = buildDprContext({
    settings,
    blocks,
    lifts,
    exercises,
    snapshot,
    injuries,
    programs,
    preferences,
    now,
  });
  return { dpr, snapshot };
}
