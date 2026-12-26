import { signState } from "@/lib/strava/crypto";
import { resetTestDb } from "@/lib/test/test-db";
import { uuidv7 } from "@jim/core";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const KEY = "test-garmin-key";
const SECRET = "webhook-secret";
const ORIGIN = "https://jim.example";
const GARMIN_USER = "4aacafe82427c251df9c9592d0c06768";

let claimsSub: string | null = USER_A;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({ data: claimsSub ? { claims: { sub: claimsSub } } : null }),
    },
  }),
}));

// after() runs once the response is sent; here the test awaits it.
const afterTasks: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<unknown>) => {
    afterTasks.push(task());
  },
}));

// A fake Garmin at the network boundary: nothing here ever reaches garmin.com.
let garmin: {
  calls: { method: string; url: URL; body: URLSearchParams; token: string | null }[];
  userId: string;
  tokenStatus: number;
  refreshes: number;
  callback: unknown;
};
function resetGarmin() {
  garmin = { calls: [], userId: GARMIN_USER, tokenStatus: 200, refreshes: 0, callback: [] };
}

function fakeFetch(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input);
  const method = init?.method ?? "GET";
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const body = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams();
  garmin.calls.push({
    method,
    url,
    body,
    token: headers.authorization?.replace("Bearer ", "") ?? null,
  });
  const json = (value: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(value), { status }));
  if (url.host === "diauth.garmin.com") {
    if (garmin.tokenStatus !== 200) return json({ error: "invalid_grant" }, garmin.tokenStatus);
    if (body.get("grant_type") === "refresh_token") garmin.refreshes++;
    const n = garmin.refreshes;
    return json({
      access_token: `access-${n}`,
      refresh_token: `refresh-${n}`,
      expires_in: 86_400,
      refresh_token_expires_in: 7_775_998,
    });
  }
  if (url.host !== "apis.garmin.com") throw new Error(`Unexpected host ${url.host}`);
  if (url.pathname.endsWith("/user/id")) return json({ userId: garmin.userId });
  if (url.pathname.endsWith("/user/registration")) {
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  return json(garmin.callback);
}

const connectRoute = await import("../connect/route");
const callbackRoute = await import("../callback/route");
const connectionRoute = await import("../connection/route");
const webhookRoute = await import("../webhook/[secret]/route");
const readinessRoute = await import("../readiness/route");
const activitiesRoute = await import("../activities/route");
const activityRoute = await import("../activities/[id]/route");
const workoutRoute = await import("../workout/[sessionId]/route");

const ENV = {
  GARMIN_CLIENT_ID: "client-id",
  GARMIN_CLIENT_SECRET: "client-secret",
  GARMIN_TOKEN_KEY: KEY,
  GARMIN_WEBHOOK_SECRET: SECRET,
};

function configure() {
  Object.assign(process.env, ENV);
}

const params = <T>(value: T) => ({ params: Promise.resolve(value) });

async function push(body: unknown, secret = SECRET) {
  const response = await webhookRoute.POST(
    new Request(`${ORIGIN}/api/garmin/webhook/${secret}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    params({ secret }),
  );
  await Promise.all(afterTasks.splice(0));
  return response;
}

function callback(query: Record<string, string>) {
  return callbackRoute.GET(
    new Request(`${ORIGIN}/api/garmin/callback?${new URLSearchParams(query)}`),
  );
}

const connect = () => callback({ code: "good", state: signState(claimsSub ?? "", KEY) });
const patchSettings = (body: unknown) =>
  connectionRoute.PATCH(
    new Request(`${ORIGIN}/api/garmin/connection`, { method: "PATCH", body: JSON.stringify(body) }),
  );
const listActivities = async () =>
  (await (await activitiesRoute.GET(new Request(`${ORIGIN}/api/garmin/activities`))).json())
    .activities as Record<string, unknown>[];
const workout = async (sessionId: string) =>
  (await workoutRoute.GET(new Request(ORIGIN), params({ sessionId }))).json();

const START = Math.floor(Date.UTC(2026, 11, 23, 23, 0) / 1000);
const activity = (over: Record<string, unknown> = {}) => ({
  userId: GARMIN_USER,
  summaryId: "9001",
  activityId: 9001,
  activityType: "STRENGTH_TRAINING",
  startTimeInSeconds: START,
  durationInSeconds: 3000,
  averageHeartRateInBeatsPerMinute: 118,
  maxHeartRateInBeatsPerMinute: 152,
  activeKilocalories: 342,
  deviceName: "Garmin CIRQA",
  ...over,
});

describe("Garmin without a database", () => {
  afterEach(() => {
    for (const name of Object.keys(ENV)) delete process.env[name];
  });

  it("is off until it's configured, without naming the variables", async () => {
    const response = await connectRoute.GET(new Request(`${ORIGIN}/api/garmin/connect`));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("GARMIN_");
  });

  it("sends the user to Garmin with a PKCE challenge", async () => {
    configure();
    const response = await connectRoute.GET(new Request(`${ORIGIN}/api/garmin/connect`));
    const url = new URL(response.headers.get("location") ?? "");
    expect(url.origin + url.pathname).toBe("https://connect.garmin.com/oauth2Confirm");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/garmin/callback`);
  });

  it("answers 404 to a webhook without the secret", async () => {
    expect((await push({ activities: [] }, "guess")).status).toBe(404);
    configure();
    expect((await push({ activities: [] }, "guess")).status).toBe(404);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("Garmin routes (#966)", () => {
  let admin: postgres.Sql;
  const previousDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES (${USER_A}, 'a@example.com'), (${USER_B}, 'b@example.com')`;
    await admin`INSERT INTO public.users (id, email, time_zone) VALUES (${USER_A}, 'a@example.com', 'America/Chicago'), (${USER_B}, 'b@example.com', 'UTC')`;
  });

  beforeEach(async () => {
    claimsSub = USER_A;
    configure();
    resetGarmin();
    vi.stubGlobal("fetch", fakeFetch);
    await admin`DELETE FROM garmin_connections`;
    await admin`DELETE FROM garmin_activities`;
    await admin`DELETE FROM garmin_days`;
    await admin`DELETE FROM body_measurements`;
    await admin`DELETE FROM sessions`;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const name of Object.keys(ENV)) delete process.env[name];
  });

  afterAll(async () => {
    process.env.DATABASE_URL = previousDatabaseUrl;
    await admin.end();
  });

  async function addSession(startOffsetMinutes: number, minutes: number, userId = USER_A) {
    const id = uuidv7();
    const start = new Date(START * 1000 + startOffsetMinutes * 60_000);
    await admin`INSERT INTO sessions (id, user_id, name, device_id, started_at, ended_at)
      VALUES (${id}, ${userId}, 'Legs', 'phone', ${start.toISOString()}, ${new Date(start.getTime() + minutes * 60_000).toISOString()})`;
    return id;
  }

  describe("connecting", () => {
    it("exchanges the code with the challenge's verifier and seals the tokens", async () => {
      const start = await connectRoute.GET(new Request(`${ORIGIN}/api/garmin/connect`));
      const authorize = new URL(start.headers.get("location") ?? "").searchParams;
      const response = await callback({ code: "good", state: authorize.get("state") ?? "" });
      expect(response.headers.get("location")).toBe(
        `${ORIGIN}/profile/settings/connections/garmin?garmin=connected`,
      );
      const verifier = garmin.calls[0]?.body.get("code_verifier") ?? "";
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      expect(Buffer.from(digest).toString("base64url")).toBe(authorize.get("code_challenge"));

      const [row] = await admin`SELECT * FROM garmin_connections`;
      expect(row?.garmin_user_id).toBe(GARMIN_USER);
      expect(JSON.stringify(row)).not.toContain("access-0");
      const info = await (await connectionRoute.GET()).json();
      expect(info).toMatchObject({
        configured: true,
        connected: true,
        workoutHeartRate: true,
        readiness: true,
        bodyweight: true,
        shareWithClaude: false,
      });
      expect(info.cardioKinds).not.toContain("walk");
      expect(JSON.stringify(info)).not.toMatch(/token|garminUserId/i);
    });

    it("refuses another user's state, a denial, and a Garmin account already in use", async () => {
      const wrong = await callback({ code: "good", state: signState(USER_B, KEY) });
      expect(wrong.headers.get("location")).toContain("garmin=error");
      const denied = await callback({ error: "access_denied" });
      expect(denied.headers.get("location")).toContain("garmin=denied");
      await connect();
      claimsSub = USER_B;
      expect((await connect()).headers.get("location")).toContain("garmin=taken");
      expect(await admin`SELECT user_id FROM garmin_connections`).toHaveLength(1);
    });

    it("saves switches, and keeps them after a reconnect", async () => {
      await connect();
      expect((await patchSettings({ cardioKinds: ["walk", "run"] })).status).toBe(204);
      expect((await patchSettings({ shareWithClaude: true })).status).toBe(204);
      expect((await patchSettings({ cardioKinds: ["golf"] })).status).toBe(400);
      expect((await patchSettings({ userId: true })).status).toBe(400);
      expect((await patchSettings({})).status).toBe(400);
      await push({ deregistrations: [{ userId: GARMIN_USER }] });
      const out = await (await connectionRoute.GET()).json();
      expect(out).toMatchObject({ connected: false, cardioKinds: ["run", "walk"] });
      expect(out.signedOutAt).not.toBeNull();
      await connect();
      expect(await (await connectionRoute.GET()).json()).toMatchObject({
        connected: true,
        signedOutAt: null,
        shareWithClaude: true,
      });
    });

    it("drops the Claude consent when a different Garmin account connects", async () => {
      await connect();
      await patchSettings({ shareWithClaude: true });
      garmin.userId = "another-garmin-account";
      await connect();
      expect(await (await connectionRoute.GET()).json()).toMatchObject({ shareWithClaude: false });
    });
  });

  describe("disconnecting", () => {
    const disconnect = (query = "") =>
      connectionRoute.DELETE(
        new Request(`${ORIGIN}/api/garmin/connection${query}`, { method: "DELETE" }),
      );

    it("ends the registration and keeps the data unless asked", async () => {
      await connect();
      await push({ activities: [activity()] });
      expect((await disconnect()).status).toBe(204);
      expect(garmin.calls.at(-1)).toMatchObject({ method: "DELETE", token: "access-0" });
      expect(await listActivities()).toHaveLength(1);
      await connect();
      await disconnect("?data=delete");
      expect(await listActivities()).toHaveLength(0);
    });

    it("deletes Garmin's weigh-ins with its data, and leaves the user's own", async () => {
      await connect();
      const weighIn = (id: string, device: string, day: number) => admin`
        INSERT INTO body_measurements (id, user_id, kind, value, unit, measured_at, device_id)
        VALUES (${id}, ${USER_A}, 'bodyweight', '180', 'lb', ${new Date(Date.UTC(2026, 11, day)).toISOString()}, ${device})`;
      await weighIn("00000000-0000-7000-8000-0000000000a1", "garmin", 1);
      await weighIn("00000000-0000-7000-8000-0000000000a2", "phone", 2);
      const live = () => admin`SELECT device_id FROM body_measurements WHERE deleted_at IS NULL`;
      await disconnect();
      expect(await live()).toHaveLength(2);
      await connect();
      await disconnect("?data=delete");
      expect(await live()).toEqual([{ device_id: "phone" }]);
      // The deleted row still reaches phones, but the weight itself is gone.
      const [gone] = await admin`SELECT value FROM body_measurements WHERE device_id = 'garmin'`;
      expect(Number(gone?.value)).toBe(0);
    });

    it("renews an expired token once and stores the replacement", async () => {
      await connect();
      await admin`UPDATE garmin_connections SET expires_at = now() - interval '1 hour'`;
      await disconnect();
      expect(garmin.refreshes).toBe(1);
      expect(garmin.calls.at(-1)?.token).toBe("access-1");
    });

    it("still forgets the link when Garmin refuses", async () => {
      await connect();
      await admin`UPDATE garmin_connections SET expires_at = now() - interval '1 hour'`;
      garmin.tokenStatus = 400;
      expect((await disconnect()).status).toBe(204);
      expect(await admin`SELECT 1 FROM garmin_connections`).toHaveLength(0);
    });
  });

  describe("incoming data", () => {
    beforeEach(connect);

    it("matches a strength activity to its workout, whichever arrives first", async () => {
      await push({ activities: [activity()] });
      expect((await listActivities())[0]?.sessionId).toBeNull();
      const session = await addSession(5, 50);
      const { activity: matched } = await workout(session);
      expect(matched).toMatchObject({ averageHeartRate: 118, maxHeartRate: 152, calories: 342 });
    });

    it("keeps one row for a summary, its details and a re-send", async () => {
      const details = {
        userId: GARMIN_USER,
        summaryId: "9001-detail",
        activityId: 9001,
        summary: activity(),
        samples: [{ startTimeInSeconds: START, heartRate: 101 }],
      };
      await push({ activityDetails: [details] });
      await push({ activities: [activity({ averageHeartRateInBeatsPerMinute: 120 })] });
      await push({ activities: [activity({ averageHeartRateInBeatsPerMinute: 120 })] });
      const list = await listActivities();
      expect(list).toHaveLength(1);
      const one = await activityRoute.GET(new Request(ORIGIN), params({ id: String(list[0]?.id) }));
      expect((await one.json()).activity).toMatchObject({
        averageHeartRate: 120,
        samples: [[0, 101, null]],
      });
    });

    it("keeps only what's switched on, and nothing for a stranger", async () => {
      const run = activity({ activityId: 2, summaryId: "2", activityType: "RUNNING" });
      const walk = activity({ activityId: 3, summaryId: "3", activityType: "WALKING" });
      const stranger = { ...run, activityId: 4, userId: "someone-else" };
      await push({ activities: [run, walk, stranger] });
      expect((await listActivities()).map((a) => a.kind)).toEqual(["run"]);
      await patchSettings({ workoutHeartRate: false, readiness: false });
      await push({
        activities: [activity()],
        hrv: [{ userId: GARMIN_USER, calendarDate: "2026-12-23", lastNightAvg: 44 }],
      });
      expect(await listActivities()).toHaveLength(1);
      expect(await admin`SELECT 1 FROM garmin_days`).toHaveLength(0);
    });

    it("stores nothing after Garmin signed Jim out", async () => {
      await push({ deregistrations: [{ userId: GARMIN_USER }], activities: [activity()] });
      expect(await listActivities()).toHaveLength(0);
    });

    it("builds a day from its separate summaries", async () => {
      const calendarDate = new Date().toISOString().slice(0, 10);
      const base = { userId: GARMIN_USER, calendarDate };
      await push({ sleeps: [{ ...base, durationInSeconds: 20_000 }] });
      await push({ hrv: [{ ...base, lastNightAvg: 44 }] });
      await push({ stressDetails: [{ ...base, timeOffsetBodyBatteryValues: { 0: 80 } }] });
      await push({
        sleeps: [{ ...base, durationInSeconds: 25_000 }],
        dailies: [{ ...base, restingHeartRateInBeatsPerMinute: 52 }],
        stressDetails: [{ ...base, timeOffsetBodyBatteryValues: { 0: 30 } }],
      });
      const body = await (await readinessRoute.GET()).json();
      expect(body.days).toMatchObject([
        {
          day: calendarDate,
          sleepSeconds: 25_000,
          hrv: 44,
          restingHeartRate: 52,
          bodyBattery: 80,
        },
      ]);
    });

    it("fetches a ping from Garmin's API only", async () => {
      garmin.callback = [activity({ userId: "someone-else" })];
      const callbackURL = "https://apis.garmin.com/wellness-api/rest/activities?token=x";
      for (const bad of [
        "https://evil.example/wellness-api/rest/activities",
        "http://apis.garmin.com/wellness-api/rest/activities",
        "https://apis.garmin.com@evil.example/wellness-api/",
        "https://apis.garmin.com:8443/wellness-api/rest/activities",
      ]) {
        await push({ activities: [{ userId: GARMIN_USER, callbackURL: bad }] });
      }
      await push({ activities: [{ userId: "someone-else", callbackURL }] });
      expect(garmin.calls.filter((c) => c.url.pathname.includes("activities"))).toHaveLength(0);
      await push({ activities: [{ userId: GARMIN_USER, callbackURL }] });
      expect(await listActivities()).toHaveLength(1);
    });

    it("answers 200 to junk, so Garmin doesn't retry it", async () => {
      for (const junk of [{}, { activities: "x" }, { activities: [null, 4, {}] }]) {
        expect((await push(junk)).status).toBe(200);
      }
    });

    it("renews a link whose refresh token is running out", async () => {
      await admin`UPDATE garmin_connections SET refresh_expires_at = now() + interval '10 days'`;
      await push({ activities: [activity()] });
      expect(garmin.refreshes).toBe(1);
      await push({ activities: [activity()] });
      expect(garmin.refreshes).toBe(1);
    });
  });

  describe("weigh-ins", () => {
    beforeEach(connect);
    const weighIn = (summaryId: string, hours: number, grams: number) => ({
      userId: GARMIN_USER,
      summaryId,
      measurementTimeInSeconds: START + hours * 3600,
      weightInGrams: grams,
    });
    const live = () =>
      admin`SELECT value, unit, device_id FROM body_measurements WHERE deleted_at IS NULL`;

    it("adds one entry a day in the user's unit, the latest winning", async () => {
      await push({ bodyComps: [weighIn("w1", 0, 80_000)] });
      await push({ bodyComps: [weighIn("w1", 0, 80_000), weighIn("w2", 1, 79_000)] });
      expect(await live()).toEqual([{ value: "174.17", unit: "lb", device_id: "garmin" }]);
    });

    it("leaves a day the user logged alone, and never brings back a deleted one", async () => {
      await push({ bodyComps: [weighIn("w1", 0, 80_000)] });
      await admin`UPDATE body_measurements SET deleted_at = now()`;
      await push({ bodyComps: [weighIn("w1", 0, 80_000)] });
      expect(await live()).toHaveLength(0);
      await admin`INSERT INTO body_measurements (user_id, value, unit, measured_at, device_id)
        VALUES (${USER_A}, 170, 'lb', ${new Date(START * 1000).toISOString()}, 'phone')`;
      await push({ bodyComps: [weighIn("w3", 1, 80_000)] });
      expect(await live()).toHaveLength(1);
    });
  });

  describe("activities by hand", () => {
    beforeEach(connect);
    const patch = (id: string, sessionId: string | null) =>
      activityRoute.PATCH(
        new Request(ORIGIN, { method: "PATCH", body: JSON.stringify({ sessionId }) }),
        params({ id }),
      );

    it("offers unused activities, links the picked one and leaves it linked", async () => {
      const session = await addSession(300, 50);
      await push({ activities: [activity()] });
      const { candidates } = await workout(session);
      expect(candidates).toHaveLength(1);
      expect((await patch(candidates[0].id, session)).status).toBe(204);
      expect((await workout(session)).activity.id).toBe(candidates[0].id);
      expect((await patch(candidates[0].id, null)).status).toBe(204);
      expect((await workout(session)).activity).toBeNull();
    });

    it("frees an activity when its workout is deleted", async () => {
      const session = await addSession(0, 50);
      await push({ activities: [activity()] });
      expect((await listActivities())[0]?.sessionId).toBe(session);
      await admin`UPDATE sessions SET deleted_at = now()`;
      expect((await listActivities())[0]?.sessionId).toBeNull();
    });

    it("removes one for good", async () => {
      await push({ activities: [activity()] });
      const id = String((await listActivities())[0]?.id);
      const remove = () =>
        activityRoute.DELETE(new Request(ORIGIN, { method: "DELETE" }), params({ id }));
      expect((await remove()).status).toBe(204);
      await push({ activities: [activity()] });
      expect(await listActivities()).toHaveLength(0);
      expect((await remove()).status).toBe(404);
      const [row] = await admin`SELECT average_heart_rate FROM garmin_activities`;
      expect(row?.average_heart_rate).toBeNull();
    });

    it("never reaches another user's activity or workout", async () => {
      await push({ activities: [activity()] });
      const id = String((await listActivities())[0]?.id);
      const theirs = await addSession(0, 50, USER_B);
      expect((await patch(id, theirs)).status).toBe(404);
      claimsSub = USER_B;
      expect(await listActivities()).toHaveLength(0);
      expect((await patch(id, null)).status).toBe(404);
      const response = await activityRoute.GET(new Request(ORIGIN), params({ id }));
      expect(response.status).toBe(404);
      claimsSub = null;
      expect((await connectionRoute.GET()).status).toBe(401);
    });
  });
});
