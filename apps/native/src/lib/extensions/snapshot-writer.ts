import {
  type PreviousSetsByKind,
  type Progression,
  type SnapshotOverview,
  type SnapshotTables,
  buildWidgetSnapshot,
  dayKey,
  exercisesWithoutHistory,
  loadActiveWorkout,
  loadPreviousSets,
  snapshotActive,
  snapshotOverview,
} from "@jim/core";
import { ACCOUNT_TOPIC, readAccount } from "../auth/account";
import { META_TOPIC, type SqliteStore, type StoreTopic } from "../db/sqlite-store";
import { SETTINGS_TOPIC, readSettings } from "../settings";
import { PROGRESSION_TOPICS, loadProgression } from "../workout/progression";
import type { Rest } from "../workout/rest-timer";
import { workoutStore } from "../workout/store";

const OVERVIEW_TOPICS: readonly StoreTopic[] = [
  META_TOPIC,
  SETTINGS_TOPIC,
  "sessions",
  "exercises",
  "routines",
  "programs",
  "programRoutines",
  "bodyMeasurements",
  "sickDays",
];

/** What each part reads. Any other topic is one the snapshot doesn't show. */
const TOPICS = {
  overview: OVERVIEW_TOPICS,
  progression: PROGRESSION_TOPICS,
  // Only finished workouts, so only a pull changes it mid-workout.
  previous: [META_TOPIC],
  active: ["sessionExercises", "sets", ACCOUNT_TOPIC],
} satisfies Record<string, readonly StoreTopic[]>;
type Part = keyof typeof TOPICS;
const PARTS = Object.keys(TOPICS) as Part[];

export interface SnapshotWriter {
  /** Marks what a write touched as out of date. False when nothing shown depends on it. */
  changed(topics: readonly StoreTopic[]): boolean;
  /** Counts the sets logged since into the 1RMs: when the app is left, as widgets come into view. */
  settle(): void;
  /** Writes the snapshot, unless it says the same as the last one. */
  write(): Promise<void>;
}

/**
 * Keeps the extensions' snapshot in step with the store. Reading years of
 * history for each logged set would hold up the next one, so the parts that
 * do are kept until something they read changes.
 */
export function createSnapshotWriter(ports: {
  store: SqliteStore;
  rest(): Rest | null;
  save(json: string): Promise<void>;
  now?: () => Date;
}): SnapshotWriter {
  const { store, rest, save, now = () => new Date() } = ports;
  const workouts = workoutStore(store);
  const versions: Record<Part, number> = { overview: 0, progression: 0, previous: 0, active: 0 };
  const kept = new Map<string, { key: string; value: Promise<unknown> }>();
  let setsLogged = false;
  let lastWritten: string | null = null;

  /** `read`'s last result, until its part changes or `scope` does. */
  function keep<T>(name: string, part: Part, scope: string, read: () => Promise<T>): Promise<T> {
    const key = `${versions[part]}:${scope}`;
    const entry = kept.get(name);
    if (entry?.key === key) return entry.value as Promise<T>;
    const value = read();
    kept.set(name, { key, value });
    // A read that failed is tried again next time, not remembered.
    value.catch(() => kept.delete(name));
    return value;
  }

  async function readOverview(at: Date): Promise<SnapshotOverview> {
    const [
      settings,
      sessions,
      sessionExercises,
      sets,
      exercises,
      programs,
      programRoutines,
      routines,
      bodyMeasurements,
      sickDays,
    ] = await Promise.all([
      readSettings(store),
      workouts.all("sessions"),
      workouts.all("sessionExercises"),
      workouts.all("sets"),
      workouts.all("exercises"),
      store.all<SnapshotTables["programs"][number]>("programs"),
      store.all<SnapshotTables["programRoutines"][number]>("programRoutines"),
      workouts.all("routines"),
      workouts.all("bodyMeasurements"),
      workouts.all("sickDays"),
    ]);
    return snapshotOverview(
      {
        settings,
        sessions,
        sessionExercises,
        sets,
        exercises,
        programs,
        programRoutines,
        routines,
        bodyMeasurements,
        sickDays,
      },
      at,
    );
  }

  async function readActive(at: Date, day: string) {
    const session = (await workouts.all("sessions")).find((row) => !row.endedAt && !row.deletedAt);
    if (!session) return null;
    const progression = await keep<Progression>("progression", "progression", day, () =>
      loadProgression(store, at),
    );
    const workout = await loadActiveWorkout(
      workouts,
      session,
      progression,
      (id) =>
        keep<PreviousSetsByKind>(`previous:${id}`, "previous", session.id, () =>
          loadPreviousSets(workouts, id, session.id),
        ),
      (ids) =>
        keep<ReadonlySet<string>>("fresh", "previous", `${session.id}:${ids.join()}`, () =>
          exercisesWithoutHistory(workouts, ids, session.id),
        ),
    );
    const resting = rest();
    const endsAt = resting?.sessionId === session.id && resting.endsAt > at ? resting.endsAt : null;
    return snapshotActive(workout, endsAt);
  }

  async function build(at: Date) {
    if (!(await readAccount(store))) {
      kept.clear();
      return buildWidgetSnapshot({ account: null, now: at });
    }
    const day = dayKey(at);
    const [overview, active] = await Promise.all([
      keep("overview", "overview", day, () => readOverview(at)),
      readActive(at, day),
    ]);
    return buildWidgetSnapshot({ account: { overview, active }, now: at });
  }

  return {
    changed(topics) {
      const touched = PARTS.filter((part) =>
        topics.some((topic) => (TOPICS[part] as readonly StoreTopic[]).includes(topic)),
      );
      for (const part of touched) versions[part]++;
      if (topics.includes("sets") || topics.includes("sessionExercises")) setsLogged = true;
      return touched.length > 0;
    },
    settle() {
      if (setsLogged) versions.overview++;
      setsLogged = false;
    },
    async write() {
      const snapshot = await build(now());
      const { generatedAt, ...content } = snapshot;
      const text = JSON.stringify(content);
      // iOS rations how often widgets may redraw.
      if (text === lastWritten) return;
      await save(JSON.stringify(snapshot));
      lastWritten = text;
    },
  };
}
