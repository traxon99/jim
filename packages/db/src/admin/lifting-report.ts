import {
  type LiftingReport,
  type PrKind,
  buildLiftingReport,
  liftingReportRangeError,
  resolveCurrentRows,
} from "@jim/core";
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import {
  type DbOrTx,
  exercises,
  personalRecords,
  sessionExercises,
  sessions,
  sets,
  users,
} from "../index";
import { recordAdminAction } from "./audit";
import type { AdminActor } from "./user-actions";

/**
 * One user's lifting report for an admin (issue #934), shared by the web
 * PDF and the MCP tool. Runs on the owner connection, so every query names
 * the user. It reads workout content, which /admin otherwise never shows,
 * so every report is written to the audit log with its range.
 */

export interface LiftingReportAccount {
  id: string;
  email: string;
  username: string | null;
  displayName: string | null;
  timeZone: string | null;
}

export type LiftingReportResult =
  | { ok: true; account: LiftingReportAccount; report: LiftingReport }
  | { ok: false; error: string };

/** A day's worth of slack each side, so the user's local days are all inside the query. */
const SLACK_MS = 36 * 60 * 60 * 1000;

export async function loadLiftingReport(
  db: DbOrTx,
  actor: AdminActor,
  userId: string,
  range: { from: string; to: string },
): Promise<LiftingReportResult> {
  const rangeError = liftingReportRangeError(range.from, range.to);
  if (rangeError) return { ok: false, error: rangeError };

  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) return { ok: false, error: "No such account" };
  const timeZone = user.timeZone ?? undefined;

  const after = new Date(Date.parse(`${range.from}T00:00:00Z`) - SLACK_MS);
  const before = new Date(Date.parse(`${range.to}T00:00:00Z`) + 24 * 60 * 60 * 1000 + SLACK_MS);

  const setRows = await db
    .select({
      set: sets,
      sessionId: sessionExercises.sessionId,
      exerciseId: sessionExercises.exerciseId,
    })
    .from(sets)
    .innerJoin(sessionExercises, eq(sets.sessionExerciseId, sessionExercises.id))
    .innerJoin(sessions, eq(sessionExercises.sessionId, sessions.id))
    .where(
      and(
        eq(sets.userId, userId),
        eq(sessions.userId, userId),
        isNull(sessionExercises.deletedAt),
        isNull(sessions.deletedAt),
        gte(sets.completedAt, after),
        lte(sets.completedAt, before),
      ),
    );
  const placeBySet = new Map(setRows.map((row) => [row.set.id, row]));
  // Every version of a set keeps the original's completedAt, so the range
  // holds whole supersede chains (as volume_report relies on).
  const current = resolveCurrentRows(setRows.map((row) => row.set)).filter((set) => !set.deletedAt);
  const reportSets = current.flatMap((set) => {
    const place = placeBySet.get(set.id);
    if (!place) return [];
    return [
      {
        sessionId: place.sessionId,
        exerciseId: place.exerciseId,
        completedAt: set.completedAt,
        kind: set.kind,
        weight: set.weight == null ? null : Number(set.weight),
        reps: set.reps,
        durationSeconds: set.durationSeconds,
        rpe: set.rpe == null ? null : Number(set.rpe),
      },
    ];
  });

  const sessionIds = [...new Set(reportSets.map((set) => set.sessionId))];
  const sessionRows = sessionIds.length
    ? await db
        .select({
          id: sessions.id,
          name: sessions.name,
          startedAt: sessions.startedAt,
          endedAt: sessions.endedAt,
        })
        .from(sessions)
        .where(and(eq(sessions.userId, userId), inArray(sessions.id, sessionIds)))
    : [];

  const prRows = await db
    .select({
      exerciseId: personalRecords.exerciseId,
      kind: personalRecords.kind,
      value: personalRecords.value,
      achievedAt: personalRecords.achievedAt,
      setId: personalRecords.setId,
    })
    .from(personalRecords)
    .where(
      and(
        eq(personalRecords.userId, userId),
        isNull(personalRecords.deletedAt),
        gte(personalRecords.achievedAt, after),
        lte(personalRecords.achievedAt, before),
      ),
    );
  // A PR from a deleted workout (or a deleted set) no longer stands.
  const liveSetIds = new Set(setRows.map((row) => row.set.id));
  const livePrs = prRows.filter((pr) => pr.setId === null || liveSetIds.has(pr.setId));

  const exerciseIds = [
    ...new Set([...reportSets.map((set) => set.exerciseId), ...livePrs.map((pr) => pr.exerciseId)]),
  ];
  const exerciseRows = exerciseIds.length
    ? await db
        .select({
          id: exercises.id,
          name: exercises.name,
          machineBrand: exercises.machineBrand,
          machineModel: exercises.machineModel,
          category: exercises.category,
          trackingType: exercises.trackingType,
          primaryMuscles: exercises.primaryMuscles,
          secondaryMuscles: exercises.secondaryMuscles,
        })
        .from(exercises)
        .where(inArray(exercises.id, exerciseIds))
    : [];

  const report = buildLiftingReport({
    from: range.from,
    to: range.to,
    timeZone,
    weekStart: user.weekStart,
    units: user.units,
    // Matches the app's own rule (apps/web/lib/settings/features.ts showsRpe).
    showRpe: (user.advancedFeatures && user.showRpe) || user.dprEnabled,
    weeklyWorkoutGoal: user.weeklyWorkoutGoal,
    sets: reportSets,
    sessions: sessionRows,
    exercises: exerciseRows,
    prs: livePrs.map((pr) => ({
      exerciseId: pr.exerciseId,
      kind: pr.kind as PrKind,
      value: Number(pr.value),
      achievedAt: pr.achievedAt,
    })),
  });

  await recordAdminAction(db, {
    actorId: actor.id,
    targetUserId: userId,
    action: "report.lifting",
    newValue: { from: range.from, to: range.to },
    via: actor.via,
    sink: actor.sink,
  });

  return {
    ok: true,
    account: {
      id: user.id,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      timeZone: user.timeZone,
    },
    report,
  };
}
