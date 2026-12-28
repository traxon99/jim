import { resetTestDb } from "@/lib/test/test-db";
import { type CoopState, SHARE_SNAPSHOT_VERSION, type ShareSnapshot } from "@jim/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const HOST = "11111111-1111-1111-1111-111111111111";
const FRIEND = "22222222-2222-2222-2222-222222222222";
const STRANGER = "33333333-3333-3333-3333-333333333333";
const SESSION = "44444444-4444-4444-4444-444444444444";

const claims = { sub: HOST, email: "alice@example.com" };
function signInAs(userId: string, email: string) {
  claims.sub = userId;
  claims.email = email;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims } }) },
  }),
}));

const groups = await import("../route");
const group = await import("../[code]/route");
const join = await import("../[code]/join/route");
const tick = await import("../[code]/state/route");
const leave = await import("../[code]/leave/route");
const cheer = await import("../[code]/cheer/route");

const snapshot: ShareSnapshot = {
  version: SHARE_SNAPSHOT_VERSION,
  kind: "routine",
  units: "lb",
  exercises: [
    {
      slug: "bent-over-barbell-row",
      name: "Bent Over Barbell Row",
      global: true,
      trackingType: "weight_reps",
      category: "strength",
      equipment: "barbell",
      mechanic: "compound",
      force: "pull",
      level: "beginner",
      primaryMuscles: ["middle back"],
      secondaryMuscles: [],
      instructions: [],
    },
  ],
  routines: [
    {
      name: "Pull Day",
      notes: null,
      kind: "strength",
      iconShape: "circle",
      iconColor: "red",
      warmupMinutes: null,
      warmupRoutine: null,
      items: [
        {
          exercise: 0,
          supersetGroup: null,
          targetSets: 3,
          targetRepsLow: 6,
          targetRepsHigh: 10,
          targetRestSeconds: 90,
          targetDurationSeconds: null,
          targetWeight: null,
          notes: null,
          progressionRule: null,
        },
      ],
    },
  ],
  program: null,
};

const state: CoopState = {
  units: "lb",
  setsDone: 1,
  setsPlanned: 3,
  current: "bent-over-barbell-row",
  lastSetAt: new Date().toISOString(),
  restSeconds: 90,
  finished: false,
  lifts: [
    {
      key: "bent-over-barbell-row",
      name: "Bent Over Barbell Row",
      planned: 3,
      sets: [{ weight: 95, reps: 10 }],
    },
  ],
  prs: [],
};

function ctx(code: string) {
  return { params: Promise.resolve({ code }) };
}
function postJson(url: string, body: unknown) {
  return new Request(url, { method: "POST", body: JSON.stringify(body) });
}
const open = (code: string) =>
  group.GET(new Request(`http://localhost/api/coop/${code}`), ctx(code));
const joinIt = (code: string) =>
  join.POST(new Request("http://localhost", { method: "POST" }), ctx(code));
const send = (code: string, body: unknown) =>
  tick.POST(postJson(`http://localhost/api/coop/${code}/state`, body), ctx(code));

describe.skipIf(!process.env.TEST_DATABASE_URL)("/api/coop (issue #976)", () => {
  let admin: postgres.Sql;
  let code: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES
      (${HOST}, 'alice@example.com'), (${FRIEND}, 'bob@example.com'), (${STRANGER}, 'eve@example.com')`;
    await admin`INSERT INTO public.users (id, email, username) VALUES
      (${HOST}, 'alice@example.com', 'alice'), (${FRIEND}, 'bob@example.com', 'bob'),
      (${STRANGER}, 'eve@example.com', 'eve')`;
  }, 30_000);

  afterAll(async () => {
    await admin.end();
  });

  it("opens a group from a routine snapshot only", async () => {
    signInAs(HOST, "alice@example.com");
    expect((await groups.POST(postJson("http://localhost/api/coop", {}))).status).toBe(400);
    const created = await groups.POST(postJson("http://localhost/api/coop", { snapshot }));
    expect(created.status).toBe(200);
    code = (await created.json()).code;
    expect(code).toMatch(/^[2-9A-Z]{8}$/);

    const view = await (await open(code)).json();
    expect(view).toMatchObject({
      name: "Pull Day",
      isMember: true,
      members: [{ isHost: true, isMe: true }],
    });
  });

  it("shows a non-member who's in it, but not their workouts", async () => {
    signInAs(HOST, "alice@example.com");
    expect((await send(code, { sessionId: SESSION, state })).status).toBe(200);

    signInAs(FRIEND, "bob@example.com");
    const view = await (await open(code)).json();
    expect(view.isMember).toBe(false);
    expect(view.members).toMatchObject([{ username: "alice", state: null }]);
    expect((await send(code, { state })).status).toBe(404);
  });

  it("joins, and members see each other's state and cheers", async () => {
    signInAs(FRIEND, "bob@example.com");
    const joined = await (await joinIt(code)).json();
    expect(joined.isMember).toBe(true);
    const live = await (await send(code, { state: { ...state, setsDone: 2 } })).json();
    expect(live.members).toMatchObject([
      { username: "alice", state: { setsDone: 1 } },
      { username: "bob", isMe: true, state: { setsDone: 2 } },
    ]);

    const cheered = await cheer.POST(
      postJson("http://localhost", { to: HOST, emoji: "👊" }),
      ctx(code),
    );
    expect(cheered.status).toBe(200);
    expect(
      (await cheer.POST(postJson("http://localhost", { to: HOST, emoji: "💩" }), ctx(code))).status,
    ).toBe(400);
    // A second cheer straight away is dropped, not stored.
    expect(
      (await cheer.POST(postJson("http://localhost", { to: HOST, emoji: "🔥" }), ctx(code))).status,
    ).toBe(200);

    signInAs(HOST, "alice@example.com");
    const hostView = await (await open(code)).json();
    expect(hostView.cheers).toMatchObject([{ fromId: FRIEND, emoji: "👊" }]);
  });

  it("refuses bad state and unknown codes", async () => {
    signInAs(HOST, "alice@example.com");
    expect((await send(code, { state: { units: "stone" } })).status).toBe(400);
    expect((await send(code, { sessionId: "nope" })).status).toBe(400);
    expect((await open("ZZZZZZZZ")).status).toBe(404);
    expect((await open("bad")).status).toBe(404);
  });

  it("stops sharing once you leave, and a stranger can't cheer", async () => {
    signInAs(STRANGER, "eve@example.com");
    expect(
      (await cheer.POST(postJson("http://localhost", { to: HOST, emoji: "👊" }), ctx(code))).status,
    ).toBe(404);

    signInAs(FRIEND, "bob@example.com");
    await leave.POST(new Request("http://localhost", { method: "POST" }), ctx(code));
    const view = await (await open(code)).json();
    expect(view.isMember).toBe(false);
    expect(view.members.every((m: { state: unknown }) => m.state === null)).toBe(true);

    signInAs(HOST, "alice@example.com");
    const hostView = await (await open(code)).json();
    const bob = hostView.members.find((m: { username: string }) => m.username === "bob");
    expect(bob).toMatchObject({ left: true, state: null, stateAt: null });
  });

  it("closes a day after it opened", async () => {
    await admin`UPDATE coop_groups SET created_at = now() - interval '25 hours'`;
    signInAs(HOST, "alice@example.com");
    expect((await open(code)).status).toBe(404);
    signInAs(FRIEND, "bob@example.com");
    expect((await joinIt(code)).status).toBe(404);
  });
});
