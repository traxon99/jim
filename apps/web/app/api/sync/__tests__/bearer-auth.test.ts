import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { resetTestDb } from "@/lib/test/test-db";
import { NextRequest } from "next/server";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startFakeAuth } from "../../../../scripts/dev-stack/fake-auth";

const USER = {
  id: "11111111-1111-1111-1111-111111111111",
  email: "a@example.com",
  password: "not-a-real-password",
};
const USER_B = "22222222-2222-2222-2222-222222222222";

let requestHeaders = new Headers();
vi.mock("next/headers", () => ({
  headers: async () => requestHeaders,
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}));

const { GET: pull } = await import("../pull/route");
const { updateSession } = await import("@/lib/supabase/proxy");

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

let stopAuth: () => Promise<void>;
let token: string;

beforeAll(async () => {
  const authUrl = `http://127.0.0.1:${await freePort()}`;
  stopAuth = await startFakeAuth(USER, Number(new URL(authUrl).port));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", authUrl);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
  const response = await fetch(`${authUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    body: JSON.stringify({ email: USER.email, password: USER.password }),
  });
  token = ((await response.json()) as { access_token: string }).access_token;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await stopAuth();
});

// The native app's requests (ADR-031): no cookie, only an access token.
describe("bearer sign-in", () => {
  const through = (path: string, authorization?: string) =>
    updateSession(
      new NextRequest(`http://localhost${path}`, {
        headers: authorization ? { authorization } : {},
      }),
    );

  it("lets a valid token through to the API, and nothing else", async () => {
    expect((await through("/api/sync/pull", `Bearer ${token}`)).status).toBe(200);
    expect((await through("/api/sync/pull", `Bearer ${token}x`)).status).toBe(401);
    expect((await through("/api/sync/pull", "Bearer nonsense")).status).toBe(401);
    expect((await through("/api/sync/pull")).status).toBe(401);
  });

  it("doesn't sign a page in", async () => {
    const response = await through("/history", `Bearer ${token}`);
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe("/login");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("a bearer token on the pull route", () => {
  let admin: postgres.Sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    for (const [id, email] of [
      [USER.id, USER.email],
      [USER_B, "b@example.com"],
    ] as const) {
      await admin`INSERT INTO auth.users (id, email) VALUES (${id}, ${email})`;
      await admin`INSERT INTO public.users (id, email) VALUES (${id}, ${email})`;
      await admin`INSERT INTO routines (user_id, name, device_id) VALUES (${id}, ${email}, 'd')`;
    }
  }, 30_000);

  afterAll(async () => {
    await admin.end();
  });

  const pullWith = async (authorization: string) => {
    requestHeaders = new Headers({ authorization });
    return pull(new Request("http://localhost/api/sync/pull?since=0"));
  };

  it("returns only the token's own rows", async () => {
    const response = await pullWith(`Bearer ${token}`);
    expect(response.status).toBe(200);
    const { changes } = (await response.json()) as { changes: { routines: { name: string }[] } };
    expect(changes.routines.map((routine) => routine.name)).toEqual([USER.email]);
  });

  it("answers 401 to a token that doesn't verify", async () => {
    expect((await pullWith(`Bearer ${token}x`)).status).toBe(401);
  });
});
