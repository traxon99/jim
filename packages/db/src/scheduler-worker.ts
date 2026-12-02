// The Postgres scheduler's worker (issue #897, ADR-028). Run it as its own
// process: `pnpm --filter @jim/db scheduler:worker` (the self-hosted stack's
// `worker` service). Polls once a second so a rest timer push lands within
// about a second of the rest ending, POSTs each due job to the web app, and
// records the outcome. Safe to run more than one: claims skip locked rows.
//
// Env: DATABASE_URL (the server's own role, not an impersonated user),
// JIM_SCHEDULER_SECRET (shared with the web app), JIM_SCHEDULER_TARGET_URL
// (the web app as this process reaches it, e.g. http://web:3000).
import { pathToFileURL } from "node:url";
import { type Db, createDb } from "./client";
import {
  type ClaimedJob,
  SCHEDULER_SIGNATURE_HEADER,
  claimDueJobs,
  finishJob,
  pruneFinishedJobs,
  signSchedulerRequest,
} from "./scheduler";

const POLL_MS = 1000;
const DELIVERY_TIMEOUT_MS = 30_000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

type Fetch = typeof fetch;

/** Delivers one job and records the outcome. */
export async function deliverJob(
  db: Db,
  job: ClaimedJob,
  options: { secret: string; targetUrl: string; fetchImpl?: Fetch },
) {
  const body = JSON.stringify(job.body);
  const url = new URL(job.path, options.targetUrl).href;
  let outcome: { ok: true } | { ok: false; error: string };
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SCHEDULER_SIGNATURE_HEADER]: signSchedulerRequest(options.secret, job.path, body),
      },
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    outcome = response.ok ? { ok: true } : { ok: false, error: `HTTP ${response.status}` };
  } catch (error) {
    outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const result = await finishJob(db, job, outcome);
  if (result !== "done") {
    console.warn(
      `[scheduler] ${job.path} ${result === "retry" ? "will retry" : "gave up"}: ${
        outcome.ok ? "" : outcome.error
      }`,
    );
  }
  return result;
}

/** One poll: claims what's due and delivers it all concurrently. */
export async function runOnce(
  db: Db,
  options: { secret: string; targetUrl: string; fetchImpl?: Fetch },
) {
  const jobs = await claimDueJobs(db);
  return Promise.all(jobs.map((job) => deliverJob(db, job, options)));
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const secret = process.env.JIM_SCHEDULER_SECRET;
  const targetUrl = process.env.JIM_SCHEDULER_TARGET_URL;
  if (!databaseUrl || !secret || !targetUrl) {
    console.error(
      "[scheduler] DATABASE_URL, JIM_SCHEDULER_SECRET and JIM_SCHEDULER_TARGET_URL are required.",
    );
    process.exit(1);
  }
  const db = createDb(databaseUrl);
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      stopping = true;
    });
  }
  console.log(`[scheduler] Delivering due jobs to ${targetUrl}.`);
  let lastPrune = 0;
  while (!stopping) {
    try {
      await runOnce(db, { secret, targetUrl });
      if (Date.now() - lastPrune > PRUNE_EVERY_MS) {
        await pruneFinishedJobs(db);
        lastPrune = Date.now();
      }
    } catch (error) {
      console.error("[scheduler] Poll failed:", error);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  void main();
}
