// The Postgres scheduler (issue #897, ADR-028): the self-hosted stand-in for
// Upstash QStash. Jim schedules three kinds of delayed callback to its own
// web app — the rest timer push (ADR-014), workout-idle alerts (ADR-021) and
// Strava posts (ADR-024). With QSTASH_TOKEN set, QStash delivers them as
// before. Without it, they go in `scheduled_jobs` and the worker
// (scheduler-worker.ts) POSTs each one when it's due, signed with
// JIM_SCHEDULER_SECRET so the web app's callback routes can tell it's real.
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type { DbOrTx } from "./client";
import { scheduledJobs } from "./schema";

/** Header carrying `t=<unix seconds>,v1=<hex hmac>` on a worker delivery. */
export const SCHEDULER_SIGNATURE_HEADER = "x-jim-scheduler-signature";

/** A delivery older than this is refused, so a captured request can't be replayed later. */
const SIGNATURE_MAX_AGE_SECONDS = 5 * 60;

/** How long a claimed job stays invisible to other workers while it's being delivered. */
const CLAIM_SECONDS = 60;

export interface ScheduleRequest {
  /** Callback path on the web app, e.g. "/api/push/rest-timer/fire". */
  path: string;
  body: unknown;
  /** When to deliver. */
  runAt: Date;
  /** Retries after the first try (QStash's `retries`). */
  retries: number;
  /** While a job with this key exists, another with the same key is dropped. */
  dedupKey?: string;
}

/** Which scheduler this deployment uses. QStash wins when configured, so hosted Jim is untouched. */
export function schedulerBackend(env: Record<string, string | undefined> = process.env) {
  if (env.QSTASH_TOKEN) return "qstash" as const;
  if (env.JIM_SCHEDULER_SECRET) return "postgres" as const;
  return null;
}

/** Puts a job in the queue. Throws when the insert fails, like a failed QStash publish. */
export async function enqueueJob(db: DbOrTx, job: ScheduleRequest): Promise<void> {
  await db
    .insert(scheduledJobs)
    .values({
      path: job.path,
      body: job.body,
      runAt: job.runAt,
      retries: job.retries,
      dedupKey: job.dedupKey ?? null,
    })
    .onConflictDoNothing();
}

function hmac(secret: string, timestamp: number, path: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${path}.${body}`).digest("hex");
}

/** The signature header value for a delivery of `body` to `path`. */
export function signSchedulerRequest(
  secret: string,
  path: string,
  body: string,
  now = Date.now(),
): string {
  const timestamp = Math.floor(now / 1000);
  return `t=${timestamp},v1=${hmac(secret, timestamp, path, body)}`;
}

/**
 * Checks a worker delivery's signature over the path and raw body. The path,
 * not the full URL, is signed: the worker reaches the web app over the
 * compose network (http://web:3000), not its public origin.
 */
export function verifySchedulerSignature(
  secret: string,
  header: string | null,
  path: string,
  body: string,
  now = Date.now(),
): boolean {
  if (!header) return false;
  const parts = new Map(
    header.split(",").map((part) => {
      const index = part.indexOf("=");
      return [part.slice(0, index).trim(), part.slice(index + 1).trim()] as const;
    }),
  );
  const timestamp = Number(parts.get("t"));
  const given = parts.get("v1");
  if (!Number.isInteger(timestamp) || !given) return false;
  if (Math.abs(now / 1000 - timestamp) > SIGNATURE_MAX_AGE_SECONDS) return false;
  const expected = Buffer.from(hmac(secret, timestamp, path, body), "hex");
  const actual = Buffer.from(given, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** QStash's backoff, min(1 day, e^(2.5·n)) seconds after the n-th failed try. */
export function retryDelaySeconds(attempt: number): number {
  return Math.min(86_400, Math.round(Math.exp(2.5 * attempt)));
}

export interface ClaimedJob {
  id: string;
  path: string;
  body: unknown;
  attempts: number;
  retries: number;
}

/** Claims up to `limit` due jobs for this worker; other workers skip them. */
export async function claimDueJobs(db: DbOrTx, limit = 20): Promise<ClaimedJob[]> {
  const rows = await db.execute<{
    id: string;
    path: string;
    body: unknown;
    attempts: number;
    retries: number;
  }>(sql`
    UPDATE scheduled_jobs SET
      attempts = attempts + 1,
      locked_until = now() + make_interval(secs => ${CLAIM_SECONDS})
    WHERE id IN (
      SELECT id FROM scheduled_jobs
      WHERE done_at IS NULL
        AND run_at <= now()
        AND (locked_until IS NULL OR locked_until < now())
      ORDER BY run_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, path, body, attempts, retries
  `);
  return [...rows];
}

/**
 * Records a delivery's outcome. 2xx finishes the job; a failure retries with
 * backoff until its retries run out, then finishes it with the error kept.
 */
export async function finishJob(
  db: DbOrTx,
  job: ClaimedJob,
  outcome: { ok: true } | { ok: false; error: string },
): Promise<"done" | "retry" | "failed"> {
  if (outcome.ok) {
    await db
      .update(scheduledJobs)
      .set({ doneAt: new Date(), lockedUntil: null, lastError: null, dedupKey: null })
      .where(eq(scheduledJobs.id, job.id));
    return "done";
  }
  if (job.attempts > job.retries) {
    await db
      .update(scheduledJobs)
      .set({ doneAt: new Date(), lockedUntil: null, lastError: outcome.error, dedupKey: null })
      .where(eq(scheduledJobs.id, job.id));
    return "failed";
  }
  await db
    .update(scheduledJobs)
    .set({
      runAt: new Date(Date.now() + retryDelaySeconds(job.attempts) * 1000),
      lockedUntil: null,
      lastError: outcome.error,
    })
    .where(eq(scheduledJobs.id, job.id));
  return "retry";
}

/** Deletes finished jobs older than `days`. */
export async function pruneFinishedJobs(db: DbOrTx, days = 7): Promise<void> {
  await db
    .delete(scheduledJobs)
    .where(
      and(
        lt(scheduledJobs.doneAt, new Date(Date.now() - days * 86_400_000)),
        sql`${scheduledJobs.doneAt} IS NOT NULL`,
      ),
    );
}

/** Pending (not finished) jobs, for tests and the admin view. */
export async function pendingJobCount(db: DbOrTx): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(scheduledJobs)
    .where(isNull(scheduledJobs.doneAt));
  return row?.count ?? 0;
}
