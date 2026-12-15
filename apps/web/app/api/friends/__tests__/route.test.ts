import { resetTestDb } from "@/lib/test/test-db";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const USER_A = "11111111-1111-1111-1111-111111111111";
const USER_B = "22222222-2222-2222-2222-222222222222";

/** Fixed workout window (matches main) so feed + week rings stay stable across CI dates. */
const LEG_DAY_START = "2026-09-28T10:00:00Z";
const LEG_DAY_END = "2026-09-28T11:00:00Z";
const LEG_DAY_STARTED_AT = "2026-09-28T10:00:00.000Z";
const WEEK_RINGS_NOW = "2026-09-28T12:00:00.000Z";

const claims = { sub: USER_A, email: "alice@example.com" };
function signInAs(userId: string, email: string) {
  claims.sub = userId;
  claims.email = email;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims } }) },
  }),
}));

const friends = await import("../route");
const weekRings = await import("../week-rings/route");
const workouts = await import("../workouts/route");
const username = await import("../../username/route");
const reactions = await import("../reactions/route");
const home = await import("../../home/route");

function jsonRequest(method: string, body: unknown, path = "/api/friends") {
  return new Request(`http://localhost${path}`, { method, body: JSON.stringify(body) });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("/api/friends", () => {
  let admin: postgres.Sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    admin = await resetTestDb();
    await admin`INSERT INTO auth.users (id, email) VALUES
      (${USER_A}, 'alice@example.com'), (${USER_B}, 'bob@example.com')`;
  }, 30_000);

  afterAll(async () => {
    await admin.end();
  });

  it("creates the user's row with an email-derived username", async () => {
    signInAs(USER_B, "bob@example.com");
    const response = await friends.GET();
    expect(await response.json()).toEqual({ username: "bob", avatar: null, friends: [] });
  });

  it("lets a user pick a new username, but not a taken one", async () => {
    signInAs(USER_A, "alice@example.com");
    const taken = await username.PUT(jsonRequest("PUT", { username: "Bob" }, "/api/username"));
    expect(taken.status).toBe(409);

    const invalid = await username.PUT(jsonRequest("PUT", { username: "a b" }, "/api/username"));
    expect(invalid.status).toBe(400);

    const ok = await username.PUT(jsonRequest("PUT", { username: "@Ally" }, "/api/username"));
    expect(await ok.json()).toEqual({ username: "ally" });
  });

  it("sends, accepts and lists a friendship, then shows the friend's workouts", async () => {
    signInAs(USER_A, "alice@example.com");
    const sent = await friends.POST(jsonRequest("POST", { username: "BOB" }));
    expect(await sent.json()).toEqual({ result: "sent" });

    signInAs(USER_B, "bob@example.com");
    const listed = await (await friends.GET()).json();
    expect(listed.friends).toMatchObject([
      { userId: USER_A, username: "ally", avatar: null, status: "pending", direction: "incoming" },
    ]);

    const accepted = await friends.PATCH(jsonRequest("PATCH", { userId: USER_A, accept: true }));
    expect(accepted.status).toBe(200);

    await admin`INSERT INTO sessions (user_id, name, device_id, started_at, ended_at)
      VALUES (${USER_B}, 'Leg Day', 'b', ${LEG_DAY_START}, ${LEG_DAY_END})`;

    signInAs(USER_A, "alice@example.com");
    const feed = await (await workouts.GET(new Request("http://test/api/friends/workouts"))).json();
    expect(feed.workouts).toEqual([
      expect.objectContaining({
        userId: USER_B,
        username: "bob",
        name: "Leg Day",
        startedAt: LEG_DAY_STARTED_AT,
        exercises: [],
        reactions: [],
      }),
    ]);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(WEEK_RINGS_NOW));
    const rings = await (await weekRings.GET()).json();
    vi.useRealTimers();

    const self = rings.people.find((person: { userId: string }) => person.userId === USER_A);
    const bob = rings.people.find((person: { userId: string }) => person.userId === USER_B);
    expect(self).toMatchObject({
      username: "ally",
      isSelf: true,
      shareWorkouts: true,
      weeklyGoal: 3,
      workoutsThisWeek: 0,
    });
    expect(bob).toMatchObject({
      username: "bob",
      shareWorkouts: true,
      workoutsThisWeek: 1,
      weeklyGoal: 3,
    });
  });

  it("serves the whole Friends tab in one request, matching the single routes (#954)", async () => {
    signInAs(USER_A, "alice@example.com");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(WEEK_RINGS_NOW));
    const response = await home.GET();
    const rings = await (await weekRings.GET()).json();
    vi.useRealTimers();
    expect(response.status).toBe(200);
    const payload = await response.json();

    expect(payload.friends).toEqual(await (await friends.GET()).json());
    expect(payload.rings).toEqual(rings.people);
    const feed = await (await workouts.GET(new Request("http://test/api/friends/workouts"))).json();
    expect(payload.workouts).toEqual(feed.workouts);
    expect(payload.posts).toEqual([]);
    expect(payload.suggestions).toEqual([]);
    expect(typeof payload.activityUnread).toBe("boolean");
  });

  it("reacts to a friend's workout and shows it to its owner", async () => {
    signInAs(USER_A, "alice@example.com");
    const workoutsList = (
      await (await workouts.GET(new Request("http://test/api/friends/workouts"))).json()
    ).workouts;
    const workout = workoutsList.find(
      (row: { name: string | null }) => row.name === "Leg Day",
    ) as (typeof workoutsList)[0];
    const path = "/api/friends/reactions";

    const bad = await reactions.POST(
      jsonRequest("POST", { sessionId: workout.sessionId, kind: "nope" }, path),
    );
    expect(bad.status).toBe(400);

    const both = await reactions.POST(
      jsonRequest(
        "POST",
        { sessionId: workout.sessionId, postId: workout.sessionId, kind: "fire" },
        path,
      ),
    );
    expect(both.status).toBe(400);

    const added = await reactions.POST(
      jsonRequest("POST", { sessionId: workout.sessionId, kind: "fire" }, path),
    );
    expect(await added.json()).toEqual({ reacted: true });
    const feed = await (await workouts.GET(new Request("http://test/api/friends/workouts"))).json();
    expect(feed.workouts[0].reactions).toEqual([{ kind: "fire", count: 1, mine: true }]);

    signInAs(USER_B, "bob@example.com");
    const own = await reactions.POST(
      jsonRequest("POST", { sessionId: workout.sessionId, kind: "fire" }, path),
    );
    expect(own.status).toBe(404);
    const received = await (await reactions.GET()).json();
    expect(received.reactions).toEqual([
      expect.objectContaining({ username: "ally", kind: "fire", sessionName: "Leg Day" }),
    ]);

    signInAs(USER_A, "alice@example.com");
    const removed = await reactions.POST(
      jsonRequest("POST", { sessionId: workout.sessionId, kind: "fire" }, path),
    );
    expect(await removed.json()).toEqual({ reacted: false });
  });

  it("404s answering a request that doesn't exist", async () => {
    signInAs(USER_A, "alice@example.com");
    const response = await friends.PATCH(jsonRequest("PATCH", { userId: USER_B, accept: true }));
    expect(response.status).toBe(404);
  });

  it("rejects a malformed user id", async () => {
    const response = await friends.DELETE(jsonRequest("DELETE", { userId: "nope" }));
    expect(response.status).toBe(400);
  });

  it("unfriends", async () => {
    signInAs(USER_A, "alice@example.com");
    const response = await friends.DELETE(jsonRequest("DELETE", { userId: USER_B }));
    expect(await response.json()).toEqual({ ok: true });
    const feed = await (await workouts.GET(new Request("http://test/api/friends/workouts"))).json();
    expect(feed.workouts).toEqual([]);
  });
});
