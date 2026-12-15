import { sql } from "drizzle-orm";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../client";
import { runAsUser } from "../user-scoped";
import { resetTestDb } from "./test-db";

const USER = "11111111-1111-4111-8111-111111111111";

interface Row extends Record<string, unknown> {
  role: string;
  uid: string;
  locks: number;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("runAsUser (#954)", () => {
  let admin: postgres.Sql;
  const db = createDb(process.env.TEST_DATABASE_URL ?? "postgres://unused");

  beforeAll(async () => {
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES (${USER}, 'a@example.com')`;
  }, 30_000);

  afterAll(async () => {
    await admin.end();
    await db.$client.end();
  });

  function whoAmI(options?: { exclusive?: boolean; readOnly?: boolean }) {
    return runAsUser(
      db,
      USER,
      async (tx) =>
        (
          await tx.execute<Row>(sql`
            SELECT current_user AS role, auth.uid()::text AS uid,
              (SELECT count(*)::int FROM pg_locks
                WHERE locktype = 'advisory' AND pid = pg_backend_pid()) AS locks`)
        )[0],
      options,
    );
  }

  it("acts as the user, holding the sync lock unless the transaction only reads", async () => {
    expect(await whoAmI()).toEqual({ role: "authenticated", uid: USER, locks: 1 });
    expect(await whoAmI({ exclusive: true })).toEqual({
      role: "authenticated",
      uid: USER,
      locks: 1,
    });
    expect(await whoAmI({ readOnly: true })).toEqual({
      role: "authenticated",
      uid: USER,
      locks: 0,
    });
  });

  it("drops the role when the transaction ends", async () => {
    await whoAmI();
    const [row] = await db.execute<{ role: string }>(sql`SELECT current_user AS role`);
    expect(row?.role).not.toBe("authenticated");
  });
});
