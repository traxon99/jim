import { deletedSessionExerciseIds } from "../history/deleted-sessions";
import {
  type PredictedOneRepMax,
  type PredictionSet,
  predictOneRepMaxNow,
} from "../history/predicted-one-rep-max";
import { type SickDaySource, sickDayKeys } from "../sick-days";
import { resolveCurrentRows } from "../sync/supersede";
import {
  type DprHistoryEntry,
  type DprSet,
  type DprSetKind,
  type RepRange,
  type RoutineRepRangeSource,
  type SessionIntensity,
  routineRepRange,
} from "./decide";
import { sessionE1rm } from "./e1rm";
import type { E1rmPoint } from "./goal";
import { type DprProfileContext, profileForLift } from "./profile";
import { countsForDpr, dprSetRpe } from "./set-kinds";
import { tempoKey } from "./tempo";

/**
 * Everything DPR derives from, read out of Dexie in one pass. DPR stores no
 * calls of its own (issue #207): every decision, goal status and log entry
 * is a pure @jim/core function of this.
 */
export interface DprSnapshot {
  /** One entry per (completed session, exercise), each tagged with its rep range. */
  history: DprHistoryEntry[];
  /** Rep ranges from every live routine, for `resolveRepRange`'s fallback. */
  routineRanges: RoutineRepRangeSource[];
  /** Each live routine lift's tempo (issue #916), for a lift's current tempo when no routine is in play. */
  routineTempos?: RoutineTempoSource[];
  /** The rows `focusCandidates` / `buildExerciseUsage` take. */
  usageRows: { exerciseId: string; sessionId: string; startedAt: Date }[];
  /** Start of the first completed session, or null with no history. */
  firstSessionAt: Date | null;
  completedSessionCount: number;
  /** Sick days (issue #779), YYYY-MM-DD: they push a block's end back like a layoff. */
  sickDays?: string[];
  /** Each lift's tier and the program goal (issue #908), set by `applyDprProfiles`. */
  profiles?: DprProfileContext | null;
}

/** The subset of each synced row the snapshot reads — Dexie and Drizzle rows both fit. */
export interface DprSourceRows {
  sessions: readonly {
    id: string;
    routineId: string | null;
    startedAt: Date;
    endedAt: Date | null;
    deletedAt: Date | null;
    intensity?: SessionIntensity | null;
    /** Where it was (issue #852); absent on older rows. */
    gymId?: string | null;
  }[];
  sessionExercises: readonly {
    id: string;
    sessionId: string;
    exerciseId: string;
    /** The lift's tempo when the workout started (issue #916); absent on older rows. */
    tempo?: string | null;
    deletedAt: Date | null;
  }[];
  sets: readonly DprSourceSet[];
  routines: readonly { id: string; updatedAt: Date; deletedAt: Date | null }[];
  routineExercises: readonly {
    routineId: string;
    exerciseId: string;
    targetRepsLow: number | null;
    targetRepsHigh: number | null;
    /** The lift's tempo (issue #916); absent on older rows. */
    tempo?: string | null;
    updatedAt: Date;
    deletedAt: Date | null;
  }[];
  /** Sick-day rows (issue #779); optional so older callers keep working. */
  sickDays?: readonly SickDaySource[];
}

export interface RoutineTempoSource {
  exerciseId: string;
  tempo: string | null;
  /** When the owning routine lift was last updated: the most recent wins. */
  updatedAt: Date;
}

export interface DprSourceSet {
  id: string;
  sessionExerciseId: string;
  setIndex: number;
  kind: DprSetKind;
  /** Postgres numeric columns arrive as strings. */
  weight: string | number | null;
  reps: number | null;
  rpe: string | number | null;
  restSeconds?: number | null;
  restTargetSeconds?: number | null;
  /** A calibration set (issue #912); absent on rows cached before the column. */
  calibration?: boolean | null;
  supersedesId: string | null;
  deletedAt: Date | null;
}

function toNumber(value: string | number | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toDprSet(row: DprSourceSet): DprSet {
  return {
    kind: row.kind,
    weight: toNumber(row.weight),
    reps: row.reps,
    rpe: toNumber(row.rpe),
    restSeconds: row.restSeconds ?? null,
    restTargetSeconds: row.restTargetSeconds ?? null,
    calibration: row.calibration === true,
  };
}

export function buildDprSnapshot(rows: DprSourceRows, defaultRange: RepRange): DprSnapshot {
  const liveRoutines = new Map(
    rows.routines.filter((routine) => !routine.deletedAt).map((routine) => [routine.id, routine]),
  );
  const routineRanges: RoutineRepRangeSource[] = [];
  const routineTempos: RoutineTempoSource[] = [];
  const rangeByRoutineExercise = new Map<string, DprSourceRows["routineExercises"][number]>();
  for (const item of rows.routineExercises) {
    const routine = liveRoutines.get(item.routineId);
    if (item.deletedAt || !routine) continue;
    routineRanges.push({
      exerciseId: item.exerciseId,
      targetRepsLow: item.targetRepsLow,
      targetRepsHigh: item.targetRepsHigh,
      updatedAt: routine.updatedAt > item.updatedAt ? routine.updatedAt : item.updatedAt,
    });
    routineTempos.push({
      exerciseId: item.exerciseId,
      tempo: tempoKey(item.tempo),
      updatedAt: item.updatedAt,
    });
    const key = `${item.routineId}:${item.exerciseId}`;
    if (!rangeByRoutineExercise.has(key)) rangeByRoutineExercise.set(key, item);
  }

  const completed = new Map(
    rows.sessions
      .filter((session) => session.endedAt && !session.deletedAt)
      .map((session) => [session.id, session]),
  );
  const deleted = deletedSessionExerciseIds(rows.sessions, rows.sessionExercises);

  const setsBySessionExercise = new Map<string, DprSourceSet[]>();
  for (const set of resolveCurrentRows(rows.sets)) {
    if (set.deletedAt) continue;
    const list = setsBySessionExercise.get(set.sessionExerciseId) ?? [];
    list.push(set);
    setsBySessionExercise.set(set.sessionExerciseId, list);
  }

  const history: DprHistoryEntry[] = [];
  const usageRows: DprSnapshot["usageRows"] = [];
  for (const sessionExercise of rows.sessionExercises) {
    if (deleted.has(sessionExercise.id)) continue;
    const session = completed.get(sessionExercise.sessionId);
    if (!session) continue;
    usageRows.push({
      exerciseId: sessionExercise.exerciseId,
      sessionId: session.id,
      startedAt: session.startedAt,
    });

    const sets = (setsBySessionExercise.get(sessionExercise.id) ?? [])
      .sort((a, b) => a.setIndex - b.setIndex)
      .map(toDprSet);
    if (sets.length === 0) continue;

    const routineItem = session.routineId
      ? rangeByRoutineExercise.get(`${session.routineId}:${sessionExercise.exerciseId}`)
      : undefined;
    const routineRange = routineRepRange(
      sessionExercise.exerciseId,
      routineItem ?? null,
      routineRanges,
    );
    history.push({
      exerciseId: sessionExercise.exerciseId,
      repRange: routineRange ?? { low: defaultRange.low, high: defaultRange.high },
      rangeFromDefault: routineRange === null,
      date: session.startedAt,
      sets,
      intensity: session.intensity ?? null,
      tempo: tempoKey(sessionExercise.tempo),
      gymId: session.gymId ?? null,
    });
  }

  let firstSessionAt: Date | null = null;
  for (const session of completed.values()) {
    if (!firstSessionAt || session.startedAt < firstSessionAt) firstSessionAt = session.startedAt;
  }

  return {
    history,
    routineRanges,
    routineTempos,
    usageRows,
    firstSessionAt,
    completedSessionCount: completed.size,
    sickDays: sickDayKeys(rows.sickDays ?? []),
  };
}

/**
 * Runs each lift on its progression profile (issue #908): sessions no routine
 * set a range for are re-keyed to the profile's range, so the call, the log
 * and the history all read the same (exercise, rep range) key. Lifts with no
 * known tier keep the user's default range.
 */
export function applyDprProfiles(
  snapshot: DprSnapshot,
  profiles: DprProfileContext | null | undefined,
): DprSnapshot {
  if (!profiles) return snapshot;
  const history = snapshot.history.map((entry) => {
    if (!entry.rangeFromDefault) return entry;
    const profile = profileForLift(profiles, entry.exerciseId);
    return profile ? { ...entry, repRange: { ...profile.repRange } } : entry;
  });
  return { ...snapshot, history, profiles };
}

/**
 * RPE-adjusted e1RM per session for one exercise (all rep ranges feed one
 * goal), oldest first. Only sessions where every working set has an RPE
 * count — same eligibility rule as the decision engine.
 */
export function e1rmSeries(history: readonly DprHistoryEntry[], exerciseId: string): E1rmPoint[] {
  const byDate = new Map<number, number>();
  for (const entry of history) {
    if (entry.exerciseId !== exerciseId) continue;
    const working = entry.sets.filter((set) => countsForDpr(set.kind) && set.weight && set.reps);
    if (working.length === 0 || working.some((set) => dprSetRpe(set) === null)) continue;
    const e1rm = sessionE1rm(entry.sets);
    const t = entry.date.getTime();
    byDate.set(t, Math.max(byDate.get(t) ?? 0, e1rm));
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, e1rm]) => ({ date: new Date(t), e1rm }));
}

/** One exercise's PRP history as the predicted 1RM (issue #713) reads it, every rep range included. */
export function predictionSetsFromHistory(
  history: readonly DprHistoryEntry[],
  exerciseId: string,
): PredictionSet[] {
  const sets: PredictionSet[] = [];
  for (const entry of history) {
    if (entry.exerciseId !== exerciseId) continue;
    for (const set of entry.sets) {
      sets.push({
        // Sessions keyed by date, as `e1rmSeries` keys them.
        sessionId: String(entry.date.getTime()),
        completedAt: entry.date,
        weight: set.weight,
        reps: set.reps,
        rpe: set.rpe,
        kind: set.kind,
      });
    }
  }
  return sets;
}

/**
 * One exercise's predicted 1RM now (issue #713), so a lift card can show it
 * next to "e1RM now".
 */
export function predictedE1rm(
  history: readonly DprHistoryEntry[],
  exerciseId: string,
  now: Date,
): PredictedOneRepMax | null {
  return predictOneRepMaxNow(predictionSetsFromHistory(history, exerciseId), now);
}
