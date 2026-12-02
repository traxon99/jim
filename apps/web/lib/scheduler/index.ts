import { serviceDb } from "@/lib/db/user-scoped";
import {
  SCHEDULER_SIGNATURE_HEADER,
  enqueueJob,
  schedulerBackend,
  verifySchedulerSignature,
} from "@jim/db";
import { Client, Receiver } from "@upstash/qstash";
import { NextResponse } from "next/server";

/**
 * One scheduler for Jim's delayed callbacks (issue #897, ADR-028): the rest
 * timer push, workout-idle alerts and Strava posts. Upstash QStash when
 * QSTASH_TOKEN is set (hosted Jim, unchanged); otherwise the Postgres queue
 * in @jim/db's scheduler.ts, delivered by its worker, when
 * JIM_SCHEDULER_SECRET is set (self-hosted Jim). Neither → not configured,
 * and callers fall back exactly as they did without QStash.
 */
export function schedulerConfigured(): boolean {
  return schedulerBackend() !== null;
}

export interface ScheduleJob {
  /** The callback's absolute URL on this app, e.g. restTimerFireUrl(request.url). */
  url: string;
  body: unknown;
  /** Deliver at this instant (unix seconds, rounded up like QStash's notBefore)… */
  notBefore?: number;
  /** …or this many seconds from now. */
  delay?: number;
  retries: number;
  deduplicationId?: string;
}

/** Schedules one callback. Throws when it couldn't be queued, like a failed QStash publish. */
export async function scheduleJob(job: ScheduleJob): Promise<void> {
  const backend = schedulerBackend();
  if (backend === "qstash") {
    await new Client().publishJSON({
      url: job.url,
      body: job.body,
      ...(job.notBefore !== undefined ? { notBefore: job.notBefore } : {}),
      ...(job.delay !== undefined ? { delay: job.delay } : {}),
      retries: job.retries,
      ...(job.deduplicationId ? { deduplicationId: job.deduplicationId } : {}),
    });
    return;
  }
  if (backend === "postgres") {
    const runAt =
      job.notBefore !== undefined
        ? new Date(job.notBefore * 1000)
        : new Date(Date.now() + (job.delay ?? 0) * 1000);
    await enqueueJob(serviceDb(), {
      path: new URL(job.url).pathname,
      body: job.body,
      runAt,
      retries: job.retries,
      dedupKey: job.deduplicationId,
    });
    return;
  }
  throw new Error("No scheduler is configured");
}

/**
 * Authenticates a scheduled callback: the Postgres worker's signature when it
 * sent one (and this app has the secret), else QStash's. Returns the error
 * response to send, or null when the request is genuine. The signed URL is
 * `fireUrl` for QStash and only its path for the worker, which reaches the
 * app over the internal network rather than its public origin.
 */
export async function verifyScheduledRequest(
  request: Request,
  rawBody: string,
  fireUrl: string,
): Promise<NextResponse | null> {
  const workerSignature = request.headers.get(SCHEDULER_SIGNATURE_HEADER);
  const secret = process.env.JIM_SCHEDULER_SECRET;
  if (workerSignature && secret) {
    return verifySchedulerSignature(secret, workerSignature, new URL(fireUrl).pathname, rawBody)
      ? null
      : NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const signature = request.headers.get("upstash-signature");
  if (!process.env.QSTASH_CURRENT_SIGNING_KEY || !process.env.QSTASH_NEXT_SIGNING_KEY) {
    return NextResponse.json({ error: "QStash signing keys are not configured" }, { status: 503 });
  }
  if (!signature) return NextResponse.json({ error: "Missing signature" }, { status: 401 });
  const valid = await new Receiver()
    .verify({ signature, body: rawBody, url: fireUrl })
    .catch(() => false);
  if (!valid) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  return null;
}
