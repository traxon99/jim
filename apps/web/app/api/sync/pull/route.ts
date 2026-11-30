import { unauthenticated } from "@/lib/api/route-helpers";
import { UnauthenticatedError, withUserDb } from "@/lib/db/user-scoped";
import { openPulledGymCards } from "@/lib/gym-cards/seal";
import { APP_VERSION_HEADER } from "@/lib/sync/app-version-header";
import type { SyncTable } from "@jim/core";
import {
  type DbOrTx,
  appOpens,
  bodyMeasurements,
  dprBlockLifts,
  dprBlocks,
  exercisePreferences,
  exercises,
  gymCards,
  gyms,
  injuries,
  painCheckins,
  partnerSets,
  personalRecords,
  programRoutines,
  programs,
  progressPhotos,
  routineExercises,
  routines,
  scheduledWorkouts,
  sessionExercises,
  sessions,
  sets,
  sickDays,
  users,
} from "@jim/db";
import { eq, gt, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { NextResponse } from "next/server";

// Every table push accepts (@jim/core's SYNC_TABLES), plus
// `scheduledWorkouts`, which only the MCP server writes. Keyed by table
// name, so a table added to SYNC_TABLES without one here fails typecheck
// (issue #554).
const PULL_TABLES: Record<SyncTable | "scheduledWorkouts", PgTable & { serverSeq: PgColumn }> = {
  routines: routines,
  routineExercises: routineExercises,
  sessions: sessions,
  sessionExercises: sessionExercises,
  sets: sets,
  personalRecords: personalRecords,
  bodyMeasurements: bodyMeasurements,
  exercises: exercises,
  programs: programs,
  programRoutines: programRoutines,
  dprBlocks: dprBlocks,
  dprBlockLifts: dprBlockLifts,
  gyms: gyms,
  injuries: injuries,
  painCheckins: painCheckins,
  sickDays: sickDays,
  exercisePreferences: exercisePreferences,
  progressPhotos: progressPhotos,
  gymCards: gymCards,
  partnerSets: partnerSets,
  scheduledWorkouts: scheduledWorkouts,
};

/**
 * Rows per table per pull (issue #489). A first pull after sign-in starts at
 * 0 and would otherwise return the whole history at once, past Vercel's
 * response size limit; the client keeps pulling while `hasMore` is set.
 */
const PULL_PAGE_SIZE = 500;

async function pullTable(
  tx: DbOrTx,
  table: PgTable,
  serverSeq: PgColumn,
  since: number,
  limit: number,
) {
  return tx.select().from(table).where(gt(serverSeq, since)).orderBy(serverSeq).limit(limit);
}

const seqOf = (row: unknown) => (row as { serverSeq: number }).serverSeq;

/**
 * Marks today as a day this account opened the app (issue #810), for the
 * admin Overview's "opened" users and version spread. At most one write an
 * hour, or when the version changes, however often the phone pulls.
 */
async function recordOpen(tx: DbOrTx, userId: string, version: string | null) {
  await tx
    .insert(appOpens)
    .values({ userId, day: sql`(now() at time zone 'utc')::date`, appVersion: version })
    .onConflictDoUpdate({
      target: [appOpens.userId, appOpens.day],
      set: { appVersion: sql`excluded.app_version`, lastOpenedAt: sql`now()` },
      setWhere: sql`${appOpens.appVersion} IS DISTINCT FROM excluded.app_version
        OR ${appOpens.lastOpenedAt} < now() - interval '1 hour'`,
    });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const version = request.headers.get(APP_VERSION_HEADER)?.slice(0, 50) || null;
  const sinceParam = url.searchParams.get("since") ?? "0";
  const since = Number(sinceParam);
  if (!Number.isInteger(since) || since < 0) {
    return NextResponse.json({ error: "since must be a non-negative integer" }, { status: 400 });
  }
  const limitParam = Number(url.searchParams.get("limit") ?? PULL_PAGE_SIZE);
  const limit =
    Number.isInteger(limitParam) && limitParam > 0
      ? Math.min(limitParam, PULL_PAGE_SIZE)
      : PULL_PAGE_SIZE;

  try {
    const result = await withUserDb(
      async (tx, userId) => {
        const changes: Record<string, unknown[]> = {};
        // The new cursor is the highest server_seq this user actually saw —
        // not the sequence's own current value, which could include rows from
        // other users (invisible under RLS). Holding the user's lock
        // exclusively (issue #488, see runAsUser) means none of this user's
        // writes is still in flight, so no lower seq can commit after this
        // pull and be skipped, and every table is read from the same state.
        let cursor = since;
        // A table that filled its page may have more rows past its last
        // seq, so this page stops at the lowest such seq across tables:
        // everything at or below it has been read from every table, and
        // nothing above it is returned yet, so the cursor never skips a row.
        let cutoff = Number.POSITIVE_INFINITY;

        for (const [name, table] of Object.entries(PULL_TABLES)) {
          const rows = await pullTable(tx, table, table.serverSeq, since, limit);
          changes[name] = rows;
          const last = rows.at(-1);
          if (rows.length === limit && last) cutoff = Math.min(cutoff, seqOf(last));
        }

        const hasMore = cutoff !== Number.POSITIVE_INFINITY;
        for (const name of Object.keys(changes)) {
          const rows = hasMore
            ? (changes[name] ?? []).filter((row) => seqOf(row) <= cutoff)
            : (changes[name] ?? []);
          changes[name] = rows;
          for (const row of rows) cursor = Math.max(cursor, seqOf(row));
        }
        // Gym card codes are stored sealed (issue #878, ADR-026): open them
        // for their owner, after the cursor has counted every row.
        changes.gymCards = openPulledGymCards(
          (changes.gymCards ?? []) as (typeof gymCards.$inferSelect)[],
        );

        // Force refresh (issue #808): the latest admin requests for this
        // account, which each device compares with the last one it acted on.
        const [account] = await tx
          .select({
            userId: users.id,
            updateRequestedAt: users.updateRequestedAt,
            resetRequestedAt: users.resetRequestedAt,
          })
          .from(users)
          .where(eq(users.id, userId));
        // Only once the account row exists (it's created lazily), and in a
        // savepoint: an admin usage count must never fail a sync.
        if (account) {
          await tx
            .transaction((sp) => recordOpen(sp, userId, version))
            .catch((error: unknown) => {
              console.error("[sync] recording the open failed:", error);
            });
        }
        const commands = account
          ? {
              userId: account.userId,
              updateRequestedAt: account.updateRequestedAt?.toISOString() ?? null,
              resetRequestedAt: account.resetRequestedAt?.toISOString() ?? null,
            }
          : null;

        return { cursor, hasMore, changes, commands };
      },
      { exclusive: true },
    );

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      return unauthenticated();
    }
    throw error;
  }
}
