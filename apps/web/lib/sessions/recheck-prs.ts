import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, type PersonalRecordRow, type SetRow, db } from "@/lib/db/schema";
import { getDeviceId } from "@/lib/sync/engine";
import {
  deletedSessionExerciseIds,
  isCardioExercise,
  isWarmupExercise,
  recomputePersonalRecords,
  resolveCurrentRows,
  tracksRepsAtWeight,
  uuidv7,
} from "@jim/core";

/**
 * Stored PRs (`personal_records`) are a cache of what set history says
 * (docs/ARCHITECTURE.md §4). Anything that rewrites history has to bring the
 * cache along: a set fixed from 6055 lb to 60 lb must not keep its PR
 * (issue #1041).
 */

/**
 * Re-checks one exercise's stored PRs from `from` on (issue #882): PRs on
 * sets that no longer stand are retired, sets that now earn one get it.
 * Call inside a transaction over sessions, sessionExercises, sets,
 * personalRecords, exercises and outbox.
 */
export async function recheckPrs(
  database: JimDatabase,
  exerciseId: string,
  from: Date,
  deviceId: string,
  now: Date,
): Promise<{ retired: number; added: number }> {
  const exercise = await database.exercises.get(exerciseId);
  const eligible = !(exercise && (isWarmupExercise(exercise) || isCardioExercise(exercise)));
  const items = await database.sessionExercises.where("exerciseId").equals(exerciseId).toArray();
  const sessions = (
    await database.sessions.bulkGet([...new Set(items.map((item) => item.sessionId))])
  ).filter((row) => row != null);
  const deleted = deletedSessionExerciseIds(sessions, items);
  const liveIds = items.map((item) => item.id).filter((id) => !deleted.has(id));
  const rawSets = liveIds.length
    ? await database.sets.where("sessionExerciseId").anyOf(liveIds).toArray()
    : [];
  const history = resolveCurrentRows(rawSets)
    .filter((set) => !set.deletedAt && set.kind !== "warmup")
    .map((set) => ({
      id: set.id,
      weight: set.weight == null ? null : Number(set.weight),
      reps: set.reps,
      completedAt: set.completedAt,
    }));
  const existing = (
    await database.personalRecords.where("exerciseId").equals(exerciseId).toArray()
  ).filter((row) => !row.deletedAt);
  const changes = recomputePersonalRecords({
    history,
    existing,
    from,
    repsAtWeight: tracksRepsAtWeight(exercise?.trackingType),
    eligible,
  });
  for (const pr of changes.retire) {
    await mutate("personalRecords", { ...pr, deletedAt: now, updatedAt: now, deviceId }, database);
  }
  const userId = sessions[0]?.userId;
  if (!userId) return { retired: changes.retire.length, added: 0 };
  for (const added of changes.add) {
    const record: PersonalRecordRow = {
      id: uuidv7(),
      userId,
      exerciseId,
      kind: added.candidate.kind,
      value: String(added.candidate.value),
      setId: added.setId,
      achievedAt: added.achievedAt,
      updatedAt: now,
      deviceId,
      deletedAt: null,
      serverSeq: 0,
    };
    await mutate("personalRecords", record, database);
  }
  return { retired: changes.retire.length, added: changes.add.length };
}

/** The tables `recheckPrs` reads and writes, for a transaction around it. */
export function recheckTables(database: JimDatabase) {
  return [
    database.sessions,
    database.sessionExercises,
    database.sets,
    database.personalRecords,
    database.exercises,
    database.outbox,
    database.syncMeta,
  ];
}

/**
 * Writes a set change (an edit, a new kind, a delete or its undo) and
 * re-checks its exercise's PRs from that set on, in one transaction, so the
 * PR rows can't lag behind the set (issue #1041).
 */
export async function writeSetAndRecheckPrs(
  row: SetRow,
  database: JimDatabase = db,
  now = new Date(),
): Promise<void> {
  const deviceId = await getDeviceId(database);
  await database.transaction("rw", recheckTables(database), async () => {
    await mutate("sets", row, database);
    const item = await database.sessionExercises.get(row.sessionExerciseId);
    if (!item) return;
    await recheckPrs(database, item.exerciseId, row.completedAt, deviceId, now);
  });
}

/** How often the heal runs on a device. */
export const PR_HEAL_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Re-checks every exercise's stored PRs against all of its history (issue
 * #1041), so a PR left behind by an older edit path, another device or a
 * bug goes away on its own. Run after a pull at most once a day
 * (`PR_HEAL_INTERVAL_MS`), never mid-workout. It's idempotent: on data that
 * already agrees it writes nothing, and a duplicate PR row (two devices
 * healing the same gap before syncing) is retired the next time.
 */
export async function healPersonalRecords(
  database: JimDatabase = db,
  now = new Date(),
): Promise<{ retired: number; added: number; ran: boolean }> {
  const meta = await database.syncMeta.get("meta");
  const last = meta?.prsHealedAt ?? 0;
  if (now.getTime() - last < PR_HEAL_INTERVAL_MS) return { retired: 0, added: 0, ran: false };
  const active = (await database.sessions.toArray()).some((row) => !row.deletedAt && !row.endedAt);
  if (active) return { retired: 0, added: 0, ran: false };

  const deviceId = await getDeviceId(database);
  const exerciseIds = new Set<string>();
  await database.sessionExercises.each((item) => {
    exerciseIds.add(item.exerciseId);
  });
  await database.personalRecords.each((row) => {
    if (!row.deletedAt) exerciseIds.add(row.exerciseId);
  });

  let retired = 0;
  let added = 0;
  const beginning = new Date(0);
  for (const exerciseId of exerciseIds) {
    await database.transaction("rw", recheckTables(database), async () => {
      const result = await recheckPrs(database, exerciseId, beginning, deviceId, now);
      retired += result.retired;
      added += result.added;
    });
  }
  await database.syncMeta.update("meta", { prsHealedAt: now.getTime() });
  return { retired, added, ran: true };
}
