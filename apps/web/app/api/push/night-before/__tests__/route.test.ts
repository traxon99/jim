import { resetTestDb } from "@/lib/test/test-db";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";
const ENDPOINT = "https://push.example/device-1";
const ROUTINE = "0192f3a0-0000-7000-8000-000000000002";

let claims: { sub: string; email: string } | null = { sub: USER_A, email: "a@example.com" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: claims ? { claims } : null }) },
  }),
}));

const published: { url: string; body: unknown; notBefore: number }[] = [];
let signatureValid = true;
const verified: { url?: string }[] = [];
vi.mock("@upstash/qstash", () => ({
  Client: class {
    async publishJSON(request: { url: string; body: unknown; notBefore: number }) {
      published.push(request);
      return { messageId: `msg_${published.length}` };
    }
  },
  Receiver: class {
    async verify(request: { url?: string }) {
      verified.push(request);
      if (!signatureValid) throw new Error("bad signature");
      return true;
    }
  },
}));

const sent: { endpoint: string; payload: string }[] = [];
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }, payload: string) => {
      sent.push({ endpoint: sub.endpoint, payload });
    },
  },
}));

const { POST, DELETE } = await import("../route");
const { POST: FIRE } = await import("../fire/route");

function schedule(body: unknown) {
  return POST(
    new Request("https://jim.example/api/push/night-before", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

function fire(body: unknown, signature: string | null = "sig") {
  const headers = new Headers();
  if (signature) headers.set("upstash-signature", signature);
  return FIRE(
    new Request("https://jim.example/api/push/night-before/fire", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
}

function hoursAhead(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

function reminder(overrides: Record<string, unknown> = {}) {
  return {
    forDay: "2031-05-06",
    routineId: ROUTINE,
    remindAt: hoursAhead(5),
    title: "Pull Day tomorrow",
    body: "Barbell Row 160 × 8 ↑ · 4 lifts · ~50 min",
    ...overrides,
  };
}

function configure() {
  process.env.QSTASH_TOKEN = "token";
  process.env.QSTASH_CURRENT_SIGNING_KEY = "current";
  process.env.QSTASH_NEXT_SIGNING_KEY = "next";
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "public";
  process.env.VAPID_PRIVATE_KEY = "private";
  process.env.VAPID_SUBJECT = "mailto:test@example.com";
}

describe("POST /api/push/night-before validation", () => {
  it("rejects malformed lists before anything else", async () => {
    expect((await schedule("{")).status).toBe(400);
    expect((await schedule({ endpoint: ENDPOINT })).status).toBe(400);
    expect(
      (await schedule({ endpoint: ENDPOINT, reminders: [reminder({ forDay: "May 6" })] })).status,
    ).toBe(400);
    expect(
      (
        await schedule({
          endpoint: ENDPOINT,
          reminders: [reminder({ remindAt: hoursAhead(24 * 30) })],
        })
      ).status,
    ).toBe(400);
    expect(
      (await schedule({ endpoint: ENDPOINT, reminders: [reminder(), reminder()] })).status,
    ).toBe(400);
  });

  it("503s when the scheduler isn't configured", async () => {
    process.env.QSTASH_TOKEN = "";
    expect((await schedule({ endpoint: ENDPOINT, reminders: [reminder()] })).status).toBe(503);
  });
});

describe("POST /api/push/night-before/fire authentication", () => {
  beforeEach(configure);

  it("rejects a missing or invalid signature and binds it to the URL", async () => {
    const body = { userId: USER_A, forDay: "2031-05-06", remindAt: hoursAhead(5) };
    expect((await fire(body, null)).status).toBe(401);
    signatureValid = false;
    expect((await fire(body)).status).toBe(401);
    signatureValid = true;
    verified.length = 0;
    expect((await fire({})).status).toBe(400);
    expect(verified[0]?.url).toBe("https://jim.example/api/push/night-before/fire");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("night-before push scheduling", () => {
  let admin: postgres.Sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES (${USER_A}, 'a@example.com'), (${USER_B}, 'b@example.com')`;
    await admin`INSERT INTO users (id, email, push_night_before) VALUES (${USER_A}, 'a@example.com', true), (${USER_B}, 'b@example.com', true)`;
    await admin`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
      VALUES (${USER_A}, ${ENDPOINT}, 'p', 'a'), (${USER_B}, 'https://push.example/b', 'p', 'a')
    `;
    await admin`INSERT INTO routines (id, user_id, name) VALUES (${ROUTINE}, ${USER_A}, 'Pull Day')`;
  }, 30_000);

  afterAll(async () => {
    await admin.end();
  });

  beforeEach(async () => {
    configure();
    claims = { sub: USER_A, email: "a@example.com" };
    published.length = 0;
    sent.length = 0;
    await admin`DELETE FROM night_before_pushes`;
    await admin`DELETE FROM sessions`;
    await admin`DELETE FROM sick_days`;
    await admin`UPDATE users SET push_night_before = true`;
  });

  it("404s for an endpoint that isn't one of the user's subscriptions", async () => {
    const body = { endpoint: "https://push.example/b", reminders: [reminder()] };
    expect((await schedule(body)).status).toBe(404);
    expect(published).toHaveLength(0);
  });

  it("schedules each reminder at its time and sends it", async () => {
    const first = reminder();
    const second = reminder({
      forDay: "2031-05-08",
      remindAt: hoursAhead(53),
      title: "Legs tomorrow",
    });
    expect((await schedule({ endpoint: ENDPOINT, reminders: [first, second] })).status).toBe(204);
    expect(published).toHaveLength(2);
    expect(published[0].url).toBe("https://jim.example/api/push/night-before/fire");
    expect(published[0].notBefore).toBe(Math.ceil(new Date(first.remindAt).getTime() / 1000));
    expect(published[0].body).toEqual({
      userId: USER_A,
      forDay: first.forDay,
      remindAt: first.remindAt,
    });

    expect((await fire(published[0].body)).status).toBe(204);
    expect(sent).toHaveLength(1);
    const payload = JSON.parse(sent[0].payload);
    expect(payload.title).toBe("Pull Day tomorrow");
    expect(payload.body).toBe(first.body);
    expect(payload.url).toBe("/workout");

    // Consumed: a redelivery sends nothing more.
    expect((await fire(published[0].body)).status).toBe(204);
    expect(sent).toHaveLength(1);
  });

  it("doesn't queue an unchanged list twice, and re-queues a moved reminder", async () => {
    const first = reminder();
    await schedule({ endpoint: ENDPOINT, reminders: [first] });
    await schedule({ endpoint: ENDPOINT, reminders: [first] });
    expect(published).toHaveLength(1);
    // New text at the same time rides the queued callback.
    await schedule({ endpoint: ENDPOINT, reminders: [{ ...first, body: "4 lifts" }] });
    expect(published).toHaveLength(1);
    await fire(published[0].body);
    expect(JSON.parse(sent[0].payload).body).toBe("4 lifts");

    await schedule({ endpoint: ENDPOINT, reminders: [first] });
    const moved = { ...first, remindAt: hoursAhead(6) };
    await schedule({ endpoint: ENDPOINT, reminders: [moved] });
    expect(published).toHaveLength(3);
    // The earlier time's callback finds the row moved and sends nothing.
    await fire(published[1].body);
    expect(sent).toHaveLength(1);
    await fire(published[2].body);
    expect(sent).toHaveLength(2);
  });

  it("drops a reminder that left the list, and clears them all on DELETE", async () => {
    const first = reminder();
    const second = reminder({ forDay: "2031-05-08", remindAt: hoursAhead(53) });
    await schedule({ endpoint: ENDPOINT, reminders: [first, second] });
    await schedule({ endpoint: ENDPOINT, reminders: [second] });
    await fire(published[0].body);
    expect(sent).toHaveLength(0);
    expect((await DELETE()).status).toBe(204);
    await fire(published[1].body);
    expect(sent).toHaveLength(0);
  });

  it("sends nothing with the switch off, on a sick day, or after training early", async () => {
    await schedule({ endpoint: ENDPOINT, reminders: [reminder()] });
    await admin`UPDATE users SET push_night_before = false WHERE id = ${USER_A}`;
    await fire(published[0].body);
    expect(sent).toHaveLength(0);

    await admin`UPDATE users SET push_night_before = true WHERE id = ${USER_A}`;
    await schedule({ endpoint: ENDPOINT, reminders: [reminder()] });
    await admin`INSERT INTO sick_days (user_id, day) VALUES (${USER_A}, '2031-05-06')`;
    await fire(published[1].body);
    expect(sent).toHaveLength(0);

    await admin`DELETE FROM sick_days`;
    await schedule({ endpoint: ENDPOINT, reminders: [reminder()] });
    await admin`
      INSERT INTO sessions (user_id, routine_id, started_at, ended_at, device_id)
      VALUES (${USER_A}, ${ROUTINE}, now(), now(), 'phone')
    `;
    await fire(published[2].body);
    expect(sent).toHaveLength(0);
  });
});
