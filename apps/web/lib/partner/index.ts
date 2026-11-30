import { mutate } from "@/lib/db/mutate";
import { type JimDatabase, type PartnerSetRow, type SessionRow, db } from "@/lib/db/schema";
import { getDeviceId } from "@/lib/sync/engine";
import { uuidv7 } from "@jim/core";

/**
 * Partner mode (issue #891, CONTEXT.md): a training partner's sets, logged on
 * this phone during one of this user's workouts. They live in `partnerSets`,
 * never in `sets`, so nothing a partner lifts reaches this user's history,
 * PRs, PRP, volume or streaks. Outbox rows like sick days, so logging works
 * offline and syncs.
 */

export const PARTNER_NAME_MAX = 40;

/** Trims and caps a typed partner name; null when nothing is left. */
export function cleanPartnerName(name: string | null | undefined): string | null {
  const trimmed = (name ?? "").replace(/\s+/g, " ").trim();
  return trimmed === "" ? null : trimmed.slice(0, PARTNER_NAME_MAX);
}

/** The same partner across workouts: names match ignoring case and spacing. */
export function samePartner(a: string, b: string): boolean {
  return cleanPartnerName(a)?.toLowerCase() === cleanPartnerName(b)?.toLowerCase();
}

/** Sets (or with null clears) who is training alongside in this workout. */
export async function setSessionPartner(
  session: SessionRow,
  name: string | null,
  database: JimDatabase = db,
): Promise<SessionRow> {
  const partnerName = cleanPartnerName(name);
  if ((session.partnerName ?? null) === partnerName) return session;
  const entity: SessionRow = {
    ...session,
    partnerName,
    updatedAt: new Date(),
    deviceId: await getDeviceId(database),
  };
  await mutate("sessions", entity, database);
  return entity;
}

export interface LogPartnerSetInput {
  userId: string;
  sessionId: string;
  sessionExerciseId: string;
  partnerName: string;
  setIndex: number;
  weight: number | null;
  reps: number | null;
}

export async function logPartnerSet(
  input: LogPartnerSetInput,
  database: JimDatabase = db,
): Promise<PartnerSetRow> {
  const partnerName = cleanPartnerName(input.partnerName);
  if (!partnerName) throw new Error("Add a partner first");
  const now = new Date();
  const entity: PartnerSetRow = {
    id: uuidv7(),
    userId: input.userId,
    sessionId: input.sessionId,
    sessionExerciseId: input.sessionExerciseId,
    partnerName,
    setIndex: input.setIndex,
    weight: input.weight == null ? null : String(input.weight),
    reps: input.reps,
    completedAt: now,
    createdAt: now,
    updatedAt: now,
    deviceId: await getDeviceId(database),
    deletedAt: null,
    serverSeq: 0,
  };
  await mutate("partnerSets", entity, database);
  return entity;
}

/** Undoes a logged partner set: tombstones it. */
export async function unlogPartnerSet(
  row: PartnerSetRow,
  database: JimDatabase = db,
): Promise<void> {
  if (row.deletedAt) return;
  const now = new Date();
  await mutate(
    "partnerSets",
    { ...row, deletedAt: now, updatedAt: now, deviceId: await getDeviceId(database) },
    database,
  );
}

/** One session's live partner sets, by session exercise, each list in set order. */
export function partnerSetsBySection(rows: readonly PartnerSetRow[]): Map<string, PartnerSetRow[]> {
  const map = new Map<string, PartnerSetRow[]>();
  for (const row of rows) {
    if (row.deletedAt) continue;
    const list = map.get(row.sessionExerciseId) ?? [];
    list.push(row);
    map.set(row.sessionExerciseId, list);
  }
  for (const list of map.values()) {
    list.sort(
      (a, b) => a.setIndex - b.setIndex || a.completedAt.getTime() - b.completedAt.getTime(),
    );
  }
  return map;
}

/** A live partner set with the lift its session exercise is for. */
export type PartnerSetOnLift = PartnerSetRow & { exerciseId: string };

/**
 * Every partner set still in the history: not undone, and in a workout and
 * on a lift that weren't deleted or cancelled. Each carries its session
 * exercise's lift, so a merge or a replaced lift is followed.
 */
export async function loadPartnerHistory(database: JimDatabase = db): Promise<PartnerSetOnLift[]> {
  const rows = (await database.partnerSets.toArray()).filter((row) => !row.deletedAt);
  if (rows.length === 0) return [];
  const sectionIds = [...new Set(rows.map((row) => row.sessionExerciseId))];
  const sessionIds = [...new Set(rows.map((row) => row.sessionId))];
  const [sections, sessions] = await Promise.all([
    database.sessionExercises.bulkGet(sectionIds),
    database.sessions.bulkGet(sessionIds),
  ]);
  const exerciseBySection = new Map<string, string>();
  for (const section of sections) {
    if (section && !section.deletedAt) exerciseBySection.set(section.id, section.exerciseId);
  }
  const liveSessions = new Set(
    sessions.filter((session) => session && !session.deletedAt).map((session) => session?.id),
  );
  const result: PartnerSetOnLift[] = [];
  for (const row of rows) {
    const exerciseId = exerciseBySection.get(row.sessionExerciseId);
    if (exerciseId && liveSessions.has(row.sessionId)) result.push({ ...row, exerciseId });
  }
  return result;
}

/**
 * The partner's last time on each lift before this workout: the sets from
 * the most recent other workout where they logged it, in set order. Keyed by
 * exercise id.
 */
export function partnerLastTimes(
  rows: readonly PartnerSetOnLift[],
  partnerName: string,
  excludeSessionId: string,
): Map<string, PartnerSetOnLift[]> {
  const latestByExercise = new Map<string, { sessionId: string; at: number }>();
  const live = rows.filter(
    (row) =>
      !row.deletedAt &&
      row.sessionId !== excludeSessionId &&
      samePartner(row.partnerName, partnerName),
  );
  for (const row of live) {
    const at = row.completedAt.getTime();
    const current = latestByExercise.get(row.exerciseId);
    if (!current || at > current.at) {
      latestByExercise.set(row.exerciseId, { sessionId: row.sessionId, at });
    }
  }
  const result = new Map<string, PartnerSetOnLift[]>();
  for (const row of live) {
    if (latestByExercise.get(row.exerciseId)?.sessionId !== row.sessionId) continue;
    const list = result.get(row.exerciseId) ?? [];
    list.push(row);
    result.set(row.exerciseId, list);
  }
  for (const list of result.values()) list.sort((a, b) => a.setIndex - b.setIndex);
  return result;
}

/**
 * Names this user has trained with, most recent first, for the partner
 * picker. Distinct ignoring case; the latest spelling wins.
 */
export function recentPartnerNames(rows: readonly PartnerSetRow[], limit = 5): string[] {
  const latest = new Map<string, { name: string; at: number }>();
  for (const row of rows) {
    if (row.deletedAt) continue;
    const key = row.partnerName.toLowerCase();
    const at = row.completedAt.getTime();
    const current = latest.get(key);
    if (!current || at > current.at) latest.set(key, { name: row.partnerName, at });
  }
  return [...latest.values()]
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((entry) => entry.name);
}
