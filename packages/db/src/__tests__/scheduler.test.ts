import { drizzle } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../client";
import {
  claimDueJobs,
  enqueueJob,
  pendingJobCount,
  retryDelaySeconds,
  signSchedulerRequest,
  verifySchedulerSignature,
} from "../scheduler";
import { runOnce } from "../scheduler-worker";
import * as schema from "../schema";
import { asUser, resetTestDb } from "./test-db";

describe("scheduler signatures (#897)", () => {
  const body = JSON.stringify({ userId: "u" });

  it("accepts its own signature over the path and body", () => {
    const header = signSchedulerRequest("secret", "/api/x", body);
    expect(verifySchedulerSignature("secret", header, "/api/x", body)).toBe(true);
  });

  it("refuses a different secret, path, body or a stale timestamp", () => {
    const header = signSchedulerRequest("secret", "/api/x", body);
    expect(verifySchedulerSignature("other", header, "/api/x", body)).toBe(false);
    expect(verifySchedulerSignature("secret", header, "/api/y", body)).toBe(false);
    expect(verifySchedulerSignature("secret", header, "/api/x", "{}")).toBe(false);
    const old = signSchedulerRequest("secret", "/api/x", body, Date.now() - 10 * 60_000);
    expect(verifySchedulerSignature("secret", old, "/api/x", body)).toBe(false);
    expect(verifySchedulerSignature("secret", null, "/api/x", body)).toBe(false);
    expect(verifySchedulerSignature("secret", "garbage", "/api/x", body)).toBe(false);
  });

  it("backs off like QStash", () => {
    expect(retryDelaySeconds(1)).toBe(12);
    expect(retryDelaySeconds(2)).toBe(148);
    expect(retryDelaySeconds(10)).toBe(86_400);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Postgres scheduler queue (#897)", () => {
  let admin: postgres.Sql;
  let db: Db;
  const delivered: { url: string; signature: string | null; body: string }[] = [];
  let status = 204;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    delivered.push({
      url,
      signature: new Headers(init.headers).get("x-jim-scheduler-signature"),
      body: String(init.body),
    });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  const options = { secret: "s3cret", targetUrl: "http://web:3000", fetchImpl };

  beforeAll(async () => {
    admin = await resetTestDb();
    db = drizzle(admin, { schema }) as unknown as Db;
  }, 30_000);

  beforeEach(async () => {
    await admin`DELETE FROM scheduled_jobs`;
    delivered.length = 0;
    status = 204;
  });

  afterAll(async () => {
    await admin.end();
  });

  it("delivers a due job once, signed, and leaves a future one alone", async () => {
    await enqueueJob(db, { path: "/api/a", body: { n: 1 }, runAt: new Date(), retries: 1 });
    await enqueueJob(db, {
      path: "/api/b",
      body: { n: 2 },
      runAt: new Date(Date.now() + 60_000),
      retries: 1,
    });
    expect(await runOnce(db, options)).toEqual(["done"]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.url).toBe("http://web:3000/api/a");
    expect(
      verifySchedulerSignature(
        "s3cret",
        delivered[0]?.signature ?? null,
        "/api/a",
        delivered[0]?.body ?? "",
      ),
    ).toBe(true);
    expect(await runOnce(db, options)).toEqual([]);
    expect(await pendingJobCount(db)).toBe(1);
  });

  it("retries a failed delivery later, then gives up", async () => {
    status = 503;
    await enqueueJob(db, { path: "/api/a", body: {}, runAt: new Date(), retries: 1 });
    expect(await runOnce(db, options)).toEqual(["retry"]);
    // Not due again until its backoff passes.
    expect(await runOnce(db, options)).toEqual([]);
    await admin`UPDATE scheduled_jobs SET run_at = now()`;
    expect(await runOnce(db, options)).toEqual(["failed"]);
    const [row] = await admin`SELECT done_at, last_error FROM scheduled_jobs`;
    expect(row?.done_at).not.toBeNull();
    expect(row?.last_error).toBe("HTTP 503");
  });

  it("drops a duplicate while the first is pending", async () => {
    const job = { path: "/api/a", body: {}, runAt: new Date(), retries: 0, dedupKey: "k" };
    await enqueueJob(db, job);
    await enqueueJob(db, job);
    expect(await pendingJobCount(db)).toBe(1);
  });

  it("never hands the same job to two workers", async () => {
    await enqueueJob(db, { path: "/api/a", body: {}, runAt: new Date(), retries: 0 });
    const [first, second] = await Promise.all([claimDueJobs(db), claimDueJobs(db)]);
    expect((first?.length ?? 0) + (second?.length ?? 0)).toBe(1);
  });

  it("is invisible to the signed-in role", async () => {
    await enqueueJob(db, { path: "/api/a", body: {}, runAt: new Date(), retries: 0 });
    const rows = await asUser(admin, "11111111-1111-1111-1111-111111111111", (tx) =>
      tx.unsafe("SELECT * FROM scheduled_jobs"),
    );
    expect(rows).toHaveLength(0);
  });
});
