import { ACTIVITY_ZIP } from "@/lib/garmin/__tests__/activity-zip";
import { signState } from "@/lib/strava/crypto";
import { resetTestDb } from "@/lib/test/test-db";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const USER = "11111111-1111-1111-1111-111111111111";
const ORIGIN = "https://jim.example";
const API_KEY = "personal-key-0123456789";
const START = Date.UTC(2026, 11, 23, 23, 0);

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: USER } } }) },
  }),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: () => {},
}));

// A fake personal API at the network boundary: nothing here reaches garmin.com.
let garmin: {
  calls: { url: URL; authorization: string }[];
  /** Statuses to answer with instead, by a piece of the path. */
  fail: Record<string, number>;
  displayName: string;
};
const paths = () => garmin.calls.map((call) => call.url.pathname);

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());

function body(path: string): unknown {
  if (path.includes("/userprofile/settings")) return { displayName: garmin.displayName };
  if (path.includes("/search/activities")) {
    return [
      {
        activityId: 9001,
        activityType: { typeKey: "strength_training" },
        beginTimestamp: START,
        duration: 3000.4,
        averageHR: 118,
        maxHR: 152,
        calories: 400,
        bmrCalories: 58,
      },
      {
        activityId: 9002,
        activityType: { typeKey: "walking" },
        beginTimestamp: START - 9_000_000,
        duration: 600,
      },
    ];
  }
  if (path.includes("/dailySleepSummariesByDate")) {
    return [{ calendarDate: today(), sleepTimeSeconds: 25_000, deepSleepSeconds: 5000 }];
  }
  if (path.includes("/hrv/daily")) {
    return { hrvSummaries: [{ calendarDate: today(), lastNightAvg: 44 }] };
  }
  if (path.includes("/dailysummaries")) {
    return {
      data: [
        { calendarDate: today(), heartRate: { restingValue: 52 }, bodyBattery: { maxValue: 81 } },
      ],
    };
  }
  if (path.includes("/weight/range")) {
    return {
      dailyWeightSummaries: [{ allWeightMetrics: [{ timestampGMT: START, weight: 80 }] }],
    };
  }
  throw new Error(`Unexpected path ${path}`);
}

async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input);
  const authorization = (init?.headers as Record<string, string>).authorization ?? "";
  garmin.calls.push({ url, authorization });
  if (url.host !== "personal.connectapi.garmin.com") throw new Error(`Unexpected ${url.host}`);
  const failure = Object.entries(garmin.fail).find(([part]) => url.pathname.includes(part));
  if (failure) return new Response("no", { status: failure[1] });
  if (url.pathname.endsWith("/personal-api-key/token")) {
    const claims = { exp: Math.floor(Date.now() / 1000) + 86_400 };
    return new Response(`h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`);
  }
  if (url.pathname.startsWith("/download-service/")) return new Response(ACTIVITY_ZIP);
  return Response.json(body(url.pathname));
}

const keyRoute = await import("../key/route");
const pullRoute = await import("../pull/route");
const connectionRoute = await import("../connection/route");
const readinessRoute = await import("../readiness/route");
const activityRoute = await import("../activities/[id]/route");
const webhookRoute = await import("../webhook/[secret]/route");
const callbackRoute = await import("../callback/route");

const post = (path: string, value: unknown) =>
  new Request(`${ORIGIN}/api/garmin/${path}`, { method: "POST", body: JSON.stringify(value) });
const connect = (key: unknown = API_KEY) => keyRoute.POST(post("key", { key }));
const pull = async (forced = false) =>
  (await (await pullRoute.POST(post("pull", { forced }))).json()).result as string;
const info = async () => (await connectionRoute.GET()).json();
const patchSettings = (value: unknown) =>
  connectionRoute.PATCH(
    new Request(`${ORIGIN}/api/garmin/connection`, {
      method: "PATCH",
      body: JSON.stringify(value),
    }),
  );

it("is off without a sealing secret, and doesn't name it", async () => {
  const response = await connect();
  expect(response.status).toBe(503);
  expect(JSON.stringify(await response.json())).not.toContain("GARMIN_");
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Garmin personal API key (#972)", () => {
  let admin: postgres.Sql;
  const previousDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES (${USER}, 'a@example.com')`;
    await admin`INSERT INTO public.users (id, email, time_zone) VALUES (${USER}, 'a@example.com', 'America/Chicago')`;
  });
  beforeEach(async () => {
    // Only the sealing secret: no Garmin app exists yet.
    process.env.GARMIN_TOKEN_KEY = "test-garmin-key";
    garmin = { calls: [], fail: {}, displayName: "lifter" };
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await admin`DELETE FROM garmin_connections`;
    await admin`DELETE FROM garmin_key_attempts`;
    await admin`DELETE FROM garmin_activities`;
    await admin`DELETE FROM garmin_days`;
    await admin`DELETE FROM body_measurements`;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const name of ["TOKEN_KEY", "CLIENT_ID", "CLIENT_SECRET", "WEBHOOK_SECRET"]) {
      delete process.env[`GARMIN_${name}`];
    }
  });
  afterAll(async () => {
    process.env.DATABASE_URL = previousDatabaseUrl;
    await admin.end();
  });

  /** As if the last pull was long enough ago to ask again. */
  const later = () =>
    admin`UPDATE garmin_connections SET pull_started_at = now() - interval '1 hour'`;

  it("checks the key with Garmin, seals it and never shows it again", async () => {
    expect(await info()).toMatchObject({ configured: false, keyAvailable: true, connected: false });
    expect((await connect(` ${API_KEY}\n`)).status).toBe(200);
    expect(garmin.calls[0]?.authorization).toBe(`ApiKey ${API_KEY}`);
    expect(garmin.calls[1]?.authorization).toMatch(/^Bearer h\./);
    const [row] = await admin`SELECT * FROM garmin_connections`;
    expect(JSON.stringify(row)).not.toContain(API_KEY);
    const shown = await info();
    expect(shown).toMatchObject({ connected: true, viaKey: true, readiness: true });
    expect(JSON.stringify(shown)).not.toMatch(/token|garminUserId|apiKey/i);
  });

  it("keeps nothing when Garmin refuses the key or can't be reached", async () => {
    garmin.fail = { "personal-api-key": 401 };
    expect((await connect()).status).toBe(400);
    garmin.fail = { "personal-api-key": 503 };
    expect((await connect()).status).toBe(502);
    const before = garmin.calls.length;
    for (const bad of ["short", "two words here", "bad\r\nheader: x", "", 5, null]) {
      expect((await connect(bad)).status).toBe(400);
    }
    expect(garmin.calls).toHaveLength(before);
    expect(await admin`SELECT 1 FROM garmin_connections`).toHaveLength(0);
  });

  it("limits how many keys can be tried an hour", async () => {
    garmin.fail = { "personal-api-key": 401 };
    for (let i = 0; i < 10; i++) expect((await connect()).status).toBe(400);
    expect((await connect()).status).toBe(429);
    await admin`UPDATE garmin_key_attempts SET window_started_at = now() - interval '2 hours'`;
    expect((await connect()).status).toBe(400);
  });

  it("won't replace a working Garmin sign-in", async () => {
    await admin`INSERT INTO garmin_connections (user_id, garmin_user_id) VALUES (${USER}, 'abc')`;
    expect((await connect()).status).toBe(409);
  });

  it("brings in a month of activities, days and weigh-ins, with heart rate from the file", async () => {
    await connect();
    expect(await pull()).toBe("pulled");
    // The walk isn't a kind that's switched on.
    const activities = await admin`SELECT * FROM garmin_activities`;
    expect(activities).toHaveLength(1);
    const response = await activityRoute.GET(new Request(ORIGIN), {
      params: Promise.resolve({ id: activities[0]?.id }),
    });
    expect((await response.json()).activity).toMatchObject({
      kind: "strength",
      durationSeconds: 3000,
      averageHeartRate: 118,
      calories: 342,
      deviceName: "CIRQA",
      samples: [
        [0, 100, 0],
        [60, 105, 12.5],
        [120, 110, 25],
        [180, null, 37.5],
        [240, 120, 50],
        [300, 125, 62.5],
      ],
    });
    expect((await (await readinessRoute.GET()).json()).days).toMatchObject([
      { day: today(), sleepSeconds: 25_000, hrv: 44, restingHeartRate: 52, bodyBattery: 81 },
    ]);
    const [weight] = await admin`SELECT value, unit, device_id FROM body_measurements`;
    expect(weight).toMatchObject({ unit: "lb", device_id: "garmin" });
    expect(Number(weight?.value)).toBeCloseTo(176.37, 1);
    expect((await info()).lastDataAt).not.toBeNull();
  });

  it("spaces pulls out, and later ones ask for less and fetch no file twice", async () => {
    await connect();
    const span = () => {
      const query = garmin.calls.findLast((c) => c.url.pathname.includes("dailysummaries"))?.url
        .searchParams;
      return (
        (Date.parse(query?.get("endDate") ?? "") - Date.parse(query?.get("startDate") ?? "")) /
        86_400_000
      );
    };
    await pull();
    expect(span()).toBe(29);
    const calls = garmin.calls.length;
    expect(await pull()).toBe("skipped");
    expect(await pull(true)).toBe("skipped");
    expect(garmin.calls).toHaveLength(calls);
    await admin`UPDATE garmin_connections SET pull_started_at = now() - interval '1 minute'`;
    expect(await pull()).toBe("skipped");
    expect(await pull(true)).toBe("pulled");
    expect(span()).toBe(2);
    expect(paths().filter((path) => path.startsWith("/download"))).toHaveLength(1);
    // The list never names the device; the name the file gave stays.
    expect((await info()).deviceName).toBe("CIRQA");
    // One token serves both pulls.
    expect(paths().filter((path) => path.endsWith("/token"))).toHaveLength(1);
  });

  it("asks for nothing that's switched off, and starts over when it's switched on", async () => {
    await connect();
    await patchSettings({ readiness: false, bodyweight: false });
    await pull();
    expect(paths().some((path) => /sleep|hrv|dailysummaries|weight/.test(path))).toBe(false);
    // A switch doesn't get around the wait between pulls.
    await patchSettings({ readiness: true });
    expect(await pull(true)).toBe("skipped");
    await later();
    expect(await pull()).toBe("pulled");
    const sleep = garmin.calls.findLast((c) => c.url.pathname.includes("sleep"));
    expect(Date.parse(today()) - Date.parse(sleep?.url.searchParams.get("startDate") ?? "")).toBe(
      29 * 86_400_000,
    );
  });

  it("keeps what worked when one kind of data fails, and tries the month again", async () => {
    await connect();
    garmin.fail = { "/hrv-service": 500, "/download-service": 429 };
    expect(await pull()).toBe("pulled");
    expect(await admin`SELECT pulled_at FROM garmin_connections`).toEqual([{ pulled_at: null }]);
    expect(await admin`SELECT samples FROM garmin_activities`).toEqual([{ samples: null }]);
    garmin.fail = {};
    await later();
    await pull();
    const [row] = await admin`SELECT samples FROM garmin_activities`;
    expect(row?.samples).toHaveLength(6);
    garmin.fail = { service: 500 };
    await later();
    expect(await pull()).toBe("failed");
    expect((await info()).connected).toBe(true);
  });

  it("treats a cut-off answer as a failure, not as nothing to report", async () => {
    await connect();
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      String(input).includes("/search/activities")
        ? new Response('[{"activityId":')
        : fakeFetch(input, init),
    );
    expect(await pull()).toBe("pulled");
    expect(await admin`SELECT pulled_at FROM garmin_connections`).toEqual([{ pulled_at: null }]);
  });

  it("goes by the switches as they are once Garmin has answered", async () => {
    await connect();
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await fakeFetch(input, init);
      if (String(input).includes("weight")) {
        await patchSettings({ readiness: false, workoutHeartRate: false, cardioKinds: ["walk"] });
      }
      return response;
    });
    await pull();
    expect(await admin`SELECT 1 FROM garmin_days`).toHaveLength(0);
    expect((await admin`SELECT kind FROM garmin_activities`).every((a) => a.kind === "walk")).toBe(
      true,
    );
    expect(await admin`SELECT pulled_at FROM garmin_connections`).toEqual([{ pulled_at: null }]);
  });

  it("gets past a file Garmin can't give, and leaves those of kinds switched off", async () => {
    await connect();
    await patchSettings({ cardioKinds: ["walk"] });
    garmin.fail = { "/activity/9001": 500 };
    await admin`INSERT INTO garmin_activities (user_id, activity_id, kind, started_at, duration_seconds)
      SELECT ${USER}, 'old-' || n, CASE n WHEN 9 THEN 'run' ELSE 'walk' END, now() - interval '20 days' - n * interval '1 minute', 600
      FROM generate_series(1, 9) n`;
    await pull();
    const without =
      await admin`SELECT activity_id FROM garmin_activities WHERE samples IS NULL ORDER BY 1`;
    expect(without.map((row) => row.activity_id)).toEqual(["9001", "old-9"]);
  });

  it("asks for a new token when Garmin ends one early, and signs out when the key is gone", async () => {
    await connect();
    await patchSettings({ shareWithClaude: true });
    garmin.fail = { "sleep-service": 401 };
    await pull();
    garmin.fail = { "personal-api-key": 401 };
    await later();
    expect(await pull()).toBe("signedOut");
    expect(await info()).toMatchObject({ connected: false, viaKey: true });
    expect(await admin`SELECT api_key_enc FROM garmin_connections`).toEqual([
      { api_key_enc: null },
    ]);
    expect(await pull(true)).toBe("skipped");
    garmin.fail = {};
    await connect("another-key-0123456789");
    expect(await info()).toMatchObject({ connected: true, shareWithClaude: true });
    garmin.displayName = "someone-else";
    await connect("another-key-0123456789");
    expect(await info()).toMatchObject({ shareWithClaude: false });
  });

  it("stores nothing that arrives after disconnecting", async () => {
    await connect();
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await fakeFetch(input, init);
      if (String(input).includes("weight")) await admin`DELETE FROM garmin_connections`;
      return response;
    });
    expect(await pull()).toBe("skipped");
    expect(await admin`SELECT 1 FROM garmin_activities`).toHaveLength(0);
    expect(await admin`SELECT 1 FROM garmin_days`).toHaveLength(0);
  });

  it("forgets the key on disconnect, without a Garmin registration to end", async () => {
    await connect();
    const calls = garmin.calls.length;
    const request = new Request(`${ORIGIN}/api/garmin/connection`, { method: "DELETE" });
    expect((await connectionRoute.DELETE(request)).status).toBe(204);
    expect(garmin.calls).toHaveLength(calls);
    expect(await admin`SELECT 1 FROM garmin_connections`).toHaveLength(0);
  });

  it("gives way to Garmin's sign-in, which clears the key", async () => {
    await connect();
    Object.assign(process.env, {
      GARMIN_CLIENT_ID: "id",
      GARMIN_CLIENT_SECRET: "secret",
      GARMIN_WEBHOOK_SECRET: "hook",
    });
    vi.stubGlobal("fetch", async (input: string | URL) =>
      String(input).includes("oauth/token")
        ? Response.json({ access_token: "a", refresh_token: "r", expires_in: 86_400 })
        : Response.json({ userId: "starter-account" }),
    );
    await callbackRoute.GET(
      new Request(
        `${ORIGIN}/api/garmin/callback?${new URLSearchParams({ code: "good", state: signState(USER, "test-garmin-key") })}`,
      ),
    );
    expect(await admin`SELECT garmin_user_id, api_key_enc FROM garmin_connections`).toEqual([
      { garmin_user_id: "starter-account", api_key_enc: null },
    ]);
    expect(await info()).toMatchObject({ connected: true, viaKey: false });
    expect(await pull(true)).toBe("skipped");
    const pushed = await webhookRoute.POST(post("webhook/hook", { activities: [] }), {
      params: Promise.resolve({ secret: "hook" }),
    });
    expect(pushed.status).toBe(200);
  });
});
