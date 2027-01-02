import { type JimDatabase, db } from "@/lib/db/schema";
import {
  type PersonalRecordEntry,
  type PrKind,
  type PrWindowDays,
  RECENT_PR_SECTION_DAYS,
  type SetWindowPr,
  windowPrsFromRows,
} from "@jim/core";
import { useLiveQuery } from "dexie-react-hooks";

/**
 * 30/60/90 day PRs (issue #1038) of the given lifts' whole histories, read
 * from the local database (`windowPrsFromRows`).
 */
export async function loadWindowPrs(
  exerciseIds: readonly string[],
  database: JimDatabase = db,
): Promise<Map<string, SetWindowPr>> {
  if (exerciseIds.length === 0) return new Map();
  const sessionExercises = await database.sessionExercises
    .where("exerciseId")
    .anyOf([...exerciseIds])
    .toArray();
  if (sessionExercises.length === 0) return new Map();
  const [sessions, sets, exercises, personalRecords] = await Promise.all([
    database.sessions.bulkGet([...new Set(sessionExercises.map((se) => se.sessionId))]),
    database.sets
      .where("sessionExerciseId")
      .anyOf(sessionExercises.map((se) => se.id))
      .toArray(),
    database.exercises.bulkGet([...exerciseIds]),
    database.personalRecords.filter((pr) => exerciseIds.includes(pr.exerciseId)).toArray(),
  ]);
  return windowPrsFromRows({
    sessions: sessions.filter((session) => session != null),
    sessionExercises,
    sets,
    exercises: exercises.filter((exercise) => exercise != null),
    personalRecords,
  });
}

const NO_WINDOW_PRS: ReadonlyMap<string, SetWindowPr> = new Map();

/** `loadWindowPrs` as a live query; empty until it loads. */
export function useWindowPrs(exerciseIds: readonly string[]): ReadonlyMap<string, SetWindowPr> {
  const key = [...new Set(exerciseIds)].sort().join(",");
  return useLiveQuery(() => loadWindowPrs(key ? key.split(",") : []), [key]) ?? NO_WINDOW_PRS;
}

/** A row of Records' "Recent PRs": an all-time PR, or a 30/60/90 day one with the PR it trails. */
export interface RecentRecordRow {
  id: string;
  exerciseId: string;
  kind: PrKind;
  value: number;
  achievedAt: Date;
  windowDays: PrWindowDays | null;
  allTimeBest: number | null;
}

/**
 * "Recent PRs" with window PRs mixed in, newest first: each lift's latest
 * window PR in the last `days` days, unless an all-time PR of the same kind
 * came at or after it (that row already says more).
 */
export function recentRecordRows(
  recent: readonly PersonalRecordEntry[],
  entries: readonly PersonalRecordEntry[],
  windowPrs: ReadonlyMap<string, SetWindowPr>,
  now: Date,
  days: number = RECENT_PR_SECTION_DAYS,
): RecentRecordRow[] {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  const latest = new Map<string, SetWindowPr>();
  for (const pr of windowPrs.values()) {
    if (pr.achievedAt.getTime() < cutoff) continue;
    const current = latest.get(pr.exerciseId);
    if (!current || pr.achievedAt > current.achievedAt) latest.set(pr.exerciseId, pr);
  }
  const rows: RecentRecordRow[] = recent.map((record) => ({
    id: record.id,
    exerciseId: record.exerciseId,
    kind: record.kind,
    value: record.value,
    achievedAt: record.achievedAt,
    windowDays: null,
    allTimeBest: null,
  }));
  for (const pr of latest.values()) {
    const beaten = entries.some(
      (entry) =>
        entry.exerciseId === pr.exerciseId &&
        entry.kind === pr.kind &&
        entry.achievedAt.getTime() >= pr.achievedAt.getTime(),
    );
    if (beaten) continue;
    rows.push({
      id: `window-${pr.setId}`,
      exerciseId: pr.exerciseId,
      kind: pr.kind,
      value: pr.value,
      achievedAt: pr.achievedAt,
      windowDays: pr.days,
      allTimeBest: pr.allTimeBest,
    });
  }
  return rows.sort((a, b) => b.achievedAt.getTime() - a.achievedAt.getTime());
}
